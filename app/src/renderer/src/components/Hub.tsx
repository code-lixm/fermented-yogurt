import { useEffect, useState } from 'react'
import { t } from '../../../shared/i18n'
import type { HubPairing, HubStatus } from '../../../shared/types'

/**
 * Settings → Remote access: other devices on the network can ask questions and start recordings.
 *
 * The hub listens on this computer only until the user lets it in. The pairing code is a secret: it is shown
 * once, on purpose, and only to the device the user is setting up.
 */
export function Hub() {
  const [status, setStatus] = useState<HubStatus>()
  const [pairing, setPairing] = useState<HubPairing>()
  const [busy, setBusy] = useState(false)

  const reload = async () => setStatus(await window.fermentedYogurt.hub.status())
  useEffect(() => {
    void reload()
  }, [])

  const toggle = async (allowed: boolean) => {
    setBusy(true)
    try {
      setStatus(await window.fermentedYogurt.hub.setAllowed(allowed))
      setPairing(undefined)
    } catch (e) {
      console.warn('the hub could not be changed', e)
    } finally {
      setBusy(false)
    }
  }

  const showPairing = async () => setPairing(await window.fermentedYogurt.hub.pair())

  return (
    <>
      <h2 className="settings-section-heading">{t('Remote access')}</h2>
      <div className="settings-group" data-testid="hub">
        <p className="settings-description" style={{ padding: '14px 20px 0' }}>{t('Other devices on this network can ask questions and start recordings. They need the pairing code.')}</p>
        <div className="settings-row">
          <div className="settings-row-copy">
            <span className="settings-label">{t('Let other devices connect')}</span>
            <p className="settings-description" data-testid="hub-address">{status?.url ?? ''}</p>
          </div>
          <div className="settings-row-actions">
            <button
              className="ghost-btn"
              data-testid="hub-toggle"
              disabled={busy}
              onClick={() => void toggle(!status?.allowed)}
            >
              {status?.allowed ? t('Stop sharing') : t('Share with this network')}
            </button>
            {status?.allowed && <button className="ghost-btn" data-testid="hub-pair" disabled={busy} onClick={() => void showPairing()}>{t('Show the pairing code')}</button>}
          </div>
        </div>
        {pairing?.token && (
          <div className="settings-row" data-testid="hub-pairing">
            <div className="settings-row-copy">
              <span className="settings-label">{t('Pairing code')}</span>
              <p className="settings-description settings-path">{pairing.url} · {pairing.token}</p>
              <p className="settings-description">{t('The pairing code is a secret. Give it only to the device you trust.')}</p>
            </div>
          </div>
        )}
      </div>
    </>
  )
}
