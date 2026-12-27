type BrowserLinkDialogProps = {
  linked: boolean;
  outdated?: boolean;
  onCheck: () => void;
  onClose: () => void;
};

export function BrowserLinkDialog({ linked, outdated = false, onCheck, onClose }: BrowserLinkDialogProps) {
  return (
    <div className="dialog-backdrop" role="presentation">
      <div className="dialog" role="dialog" aria-modal="true" aria-label="Link your browser">
        <header className="dialog-head">
          <div>
            <div className="dialog-eyebrow">BROWSER LINK</div>
            <h2 className="dialog-title">Let Jarvis click and type</h2>
          </div>
          <button type="button" className="dialog-close" onClick={onClose} aria-label="Close">
            &times;
          </button>
        </header>
        <div className="dialog-body">
          <p className={`browser-status ${linked ? 'is-linked' : ''}`} role="status">
            {linked && outdated
              ? 'Browser linked, but the Jarvis extension is an old copy. Reload it to play videos and use the newest actions.'
              : linked
                ? 'Browser linked. Ask Jarvis to read, click, type, or scroll in the tab you used last.'
                : 'The browser link is not active yet. Install the Jarvis extension once, with these steps:'}
          </p>
          {linked && outdated && (
            <ol className="browser-help-steps">
              <li>
                Open a new tab and go to <code>chrome://extensions</code>. In Edge, go to <code>edge://extensions</code>.
              </li>
              <li>
                Find <strong>Jarvis Browser Control</strong> and click the <strong>reload</strong> arrow on its card. If you
                loaded it from an old copy of the <code>extension.zip</code> file, download the new copy and load that folder
                instead.
              </li>
              <li>
                Come back to this tab and reload it. The button above the chat will say <strong>Browser linked</strong> again.
              </li>
            </ol>
          )}
          {!linked && (
            <ol className="browser-help-steps">
              <li>
                Find the <code>extension</code> folder inside the Jarvis project folder on your computer. Keep the folder
                where it is.
              </li>
              <li>
                Open a new tab and go to <code>chrome://extensions</code>. In Edge, go to <code>edge://extensions</code>.
              </li>
              <li>
                Turn on <strong>Developer mode</strong> in the top-right corner.
              </li>
              <li>
                Click <strong>Load unpacked</strong> and choose the <code>extension</code> folder.
              </li>
              <li>
                Come back to this tab and reload it. The button above the chat will say <strong>Browser linked</strong>.
              </li>
            </ol>
          )}
          <p className="browser-help-note">
            Chrome will say the extension can read and change data on websites. Jarvis uses that power only for the tab you
            ask it to control. Some pages, like browser settings and the Chrome Web Store, stay blocked. You can remove the
            extension any time from the extensions page.
          </p>
          <p className="browser-help-note">
            Commands: <em>&quot;read this tab&quot;</em>, <em>&quot;click Sign in&quot;</em>,{' '}
            <em>&quot;type hello in the search box and press enter&quot;</em>, <em>&quot;scroll down&quot;</em>,{' '}
            <em>&quot;go back&quot;</em>, <em>&quot;reload&quot;</em>, <em>&quot;list tabs&quot;</em>,{' '}
            <em>&quot;switch to tab 2&quot;</em>, <em>&quot;next tab&quot;</em>, <em>&quot;close this tab&quot;</em>.
          </p>
          <div className="dialog-actions">
            <button type="button" className="small-btn is-primary" onClick={onCheck}>
              {linked ? 'Close' : 'Check again'}
            </button>
            {!linked && (
              <button type="button" className="small-btn is-ghost" onClick={onClose}>
                Close
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
