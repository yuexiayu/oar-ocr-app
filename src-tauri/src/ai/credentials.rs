use windows_sys::Win32::Security::Credentials::*;

fn target() -> Vec<u16> {
    "app.oarocr.workbench/ai/v1\0".encode_utf16().collect()
}

pub(super) fn save(endpoint: &str, key: &str) -> Result<(), String> {
    let mut blob = format!("{endpoint}\n{key}").into_bytes();
    if blob.len() > 2560 {
        return Err("地址和密钥过长，无法保存到系统凭据库".into());
    }
    let mut name = target();
    let mut user: Vec<u16> = "OCR AI\0".encode_utf16().collect();
    let record = CREDENTIALW {
        Type: CRED_TYPE_GENERIC,
        TargetName: name.as_mut_ptr(),
        UserName: user.as_mut_ptr(),
        CredentialBlob: blob.as_mut_ptr(),
        CredentialBlobSize: blob.len() as u32,
        Persist: CRED_PERSIST_LOCAL_MACHINE,
        ..Default::default()
    };
    // The record only borrows local buffers for this synchronous call.
    if unsafe { CredWriteW(&record, 0) } == 0 {
        return Err("系统凭据写入失败，请取消记住密钥后重试".into());
    }
    Ok(())
}

pub(super) fn load(endpoint: &str) -> Result<String, String> {
    let mut record = std::ptr::null_mut();
    // Only read our application's single credential. Copy it before CredFree.
    let value = unsafe {
        if CredReadW(target().as_ptr(), CRED_TYPE_GENERIC, 0, &mut record) == 0 {
            return Err("未找到已保存的密钥，请重新填写".into());
        }
        let cred = &*record;
        let value = if cred.CredentialBlob.is_null() {
            None
        } else {
            let bytes =
                std::slice::from_raw_parts(cred.CredentialBlob, cred.CredentialBlobSize as usize);
            std::str::from_utf8(bytes).ok().map(str::to_owned)
        };
        CredFree(record.cast());
        value
    };
    value
        .as_deref()
        .and_then(|s| s.split_once('\n'))
        .filter(|(url, _)| *url == endpoint)
        .map(|(_, key)| key.to_owned())
        .ok_or_else(|| "已存密钥与当前接口不匹配，请重新填写".into())
}

pub(super) fn clear() -> Result<(), String> {
    if unsafe { CredDeleteW(target().as_ptr(), CRED_TYPE_GENERIC, 0) } == 0
        && std::io::Error::last_os_error().raw_os_error() != Some(1168)
    {
        return Err("无法清除已保存的密钥".into());
    }
    Ok(())
}
