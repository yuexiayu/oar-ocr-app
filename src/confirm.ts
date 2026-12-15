// Tauri's dialog plugin replaces window.confirm with an asynchronous API.
// Use one accessible modal for the desktop and browser workbenches.
export function confirmAction(message: string, action: string): Promise<boolean> {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog')
    dialog.ondragover = dialog.ondrop = event => event.preventDefault()
    dialog.className = 'confirm-action'
    dialog.setAttribute('aria-label', action)
    const prompt = document.createElement('p')
    prompt.textContent = message
    const cancel = document.createElement('button')
    cancel.textContent = '取消'
    cancel.className = 'quiet'
    cancel.autofocus = true
    cancel.onclick = () => dialog.close()
    const ok = document.createElement('button')
    ok.className = 'primary'
    ok.textContent = action
    ok.onclick = () => dialog.close('confirmed')
    dialog.onclose = () => {
      dialog.remove()
      resolve(dialog.returnValue === 'confirmed')
    }
    dialog.append(prompt, cancel, ok)
    document.body.append(dialog)
    dialog.showModal()
  })
}
