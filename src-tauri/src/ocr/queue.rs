use super::{validate, Backend, Engine, Page, CANCELLED};
use std::{
    collections::VecDeque,
    panic::{catch_unwind, AssertUnwindSafe},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Condvar, Mutex,
    },
    thread,
};
use tokio::sync::oneshot;

type Response = Result<Page, String>;
const MAX_WAITING: usize = 2;

struct Job {
    id: String,
    bytes: Vec<u8>,
    ext: String,
    response: oneshot::Sender<Response>,
}

#[derive(Default)]
struct State {
    pending: VecDeque<Job>,
    active: Option<(String, Arc<AtomicBool>)>,
    closing: bool,
}

impl State {
    fn enqueue(
        &mut self,
        id: &str,
        bytes: &[u8],
        ext: &str,
    ) -> Result<oneshot::Receiver<Response>, String> {
        validate(ext, bytes.len())?;
        if id.is_empty() || id.len() > 64 {
            return Err("识别任务编号无效".into());
        }
        if self.active.as_ref().is_some_and(|(key, _)| key == id)
            || self.pending.iter().any(|job| job.id == id)
        {
            return Err("重复的识别任务编号".into());
        }
        if self.pending.len() >= MAX_WAITING {
            return Err("识别队列已满，请稍后重试".into());
        }
        let (response, receiver) = oneshot::channel();
        self.pending.push_back(Job {
            id: id.to_owned(),
            bytes: bytes.to_vec(),
            ext: ext.to_owned(),
            response,
        });
        Ok(receiver)
    }

    fn cancel(&mut self, id: &str) -> bool {
        if let Some(index) = self.pending.iter().position(|job| job.id == id) {
            let job = self.pending.remove(index).unwrap();
            let _ = job.response.send(Err(CANCELLED.into()));
            return true;
        }
        if let Some((key, stop)) = &self.active {
            if key == id {
                stop.store(true, Ordering::Release);
                return true;
            }
        }
        false
    }
}

#[derive(Default)]
struct Shared {
    state: Mutex<State>,
    wake: Condvar,
}

pub struct OcrQueue {
    shared: Arc<Shared>,
    backend: Result<Backend, String>,
}

impl OcrQueue {
    pub fn new() -> Self {
        let shared = Arc::new(Shared::default());
        let backend = Backend::detect().and_then(|backend| {
            let worker = shared.clone();
            let config = backend.clone();
            thread::Builder::new()
                .name("ocr-worker".into())
                .spawn(move || worker.run(config))
                .map_err(|e| format!("无法启动识别线程，{e}"))?;
            Ok(backend)
        });
        Self { shared, backend }
    }

    pub fn backend(&self) -> Result<&'static str, String> {
        self.backend
            .as_ref()
            .map(Backend::name)
            .map_err(Clone::clone)
    }

    pub fn submit(
        &self,
        id: &str,
        bytes: &[u8],
        ext: &str,
    ) -> Result<oneshot::Receiver<Response>, String> {
        self.backend()?;
        let receiver = self.shared.state.lock().unwrap().enqueue(id, bytes, ext)?;
        self.shared.wake.notify_one();
        Ok(receiver)
    }

    pub fn cancel(&self, id: &str) -> bool {
        self.shared.state.lock().unwrap().cancel(id)
    }
}

impl Shared {
    fn run(&self, backend: Backend) {
        let mut engine = Engine::new(backend);
        loop {
            let stop = Arc::new(AtomicBool::new(false));
            let job = {
                let state = self.state.lock().unwrap();
                let mut state = self
                    .wake
                    .wait_while(state, |s| !s.closing && s.pending.is_empty())
                    .unwrap();
                if state.closing {
                    return;
                }
                let job = state.pending.pop_front().unwrap();
                state.active = Some((job.id.clone(), stop.clone()));
                job
            };
            // Don't hold the queue mutex while the inference library is running.
            let result = catch_unwind(AssertUnwindSafe(|| {
                engine.recognize(&job.bytes, &job.ext, &stop)
            }))
            .unwrap_or_else(|_| {
                engine.resident = None;
                Err("识别引擎异常，下一次任务将重新加载模型".into())
            });
            let mut state = self.state.lock().unwrap();
            state.active = None;
            let _ = job.response.send(super::check_cancel(&stop).and(result));
        }
    }
}

impl Drop for OcrQueue {
    fn drop(&mut self) {
        let mut state = self.shared.state.lock().unwrap();
        state.closing = true;
        if let Some((_, stop)) = &state.active {
            stop.store(true, Ordering::Release);
        }
        state.pending.clear();
        self.shared.wake.notify_one();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bounded_fifo_cancellation_frees_slot() {
        let mut state = State::default();
        let first = state.enqueue("a", b"1", "png").unwrap();
        assert!(state.enqueue("a", b"1", "png").is_err());
        let _second = state.enqueue("b", b"2", "jpg").unwrap();
        assert!(state.enqueue("c", b"3", "jpg").is_err());
        assert!(state.cancel("a"));
        assert!(!state.cancel("a"));
        assert_eq!(first.blocking_recv().unwrap().unwrap_err(), CANCELLED);
        let _third = state.enqueue("c", b"3", "png").unwrap();
        assert_eq!(state.pending.pop_front().unwrap().id, "b");
        assert_eq!(state.pending.pop_front().unwrap().id, "c");
    }

    #[test]
    fn active_cancel_only_targets_requested_job() {
        let stop = Arc::new(AtomicBool::new(false));
        let mut state = State {
            active: Some(("active".into(), stop.clone())),
            ..State::default()
        };
        assert!(!state.cancel("stale"));
        assert!(!stop.load(Ordering::Acquire));
        assert!(state.cancel("active"));
        assert!(state.cancel("active"));
        assert!(stop.load(Ordering::Acquire));
    }
}
