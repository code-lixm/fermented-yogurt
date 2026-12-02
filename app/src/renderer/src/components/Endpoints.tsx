import { useEffect, useState } from 'react'
import { t } from '../../../shared/i18n'
import type { EndpointConfig, EndpointInput, EndpointKind, EndpointState, SyncSummary } from '../../../shared/types'
import { Check, Loader, Plus } from './Icons'

const KINDS: { id: EndpointKind; label: () => string }[] = [
  { id: 'local', label: () => t('A folder on this computer') },
  { id: 'webdav', label: () => t('A WebDAV server') },
  { id: 's3', label: () => t('An S3 bucket') },
]

const emptyForm = (): EndpointInput => ({ kind: 'local', label: '', target: '', username: '', password: '' })

/** What the endpoint said when it was asked. */
type Said = { id: string; ok: boolean; text: string }

/**
 * Settings → Storage: the endpoints the meetings are copied to. A folder on this computer, a WebDAV server
 * (Nextcloud and the like) or an S3 bucket. The meetings stay on this computer; the endpoint is a copy.
 */
export function Endpoints() {
  const [state, setState] = useState<EndpointState>()
  const [form, setForm] = useState<EndpointInput>(emptyForm())
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState<string>()
  const [said, setSaid] = useState<Said[]>()
  const [lastSync, setLastSync] = useState<SyncSummary>()

  const reload = async () => setState(await window.fermentedYogurt.endpoints.list())
  useEffect(() => {
    void reload()
  }, [])
  // the app syncs on its own too; this shows what that did
  useEffect(() => window.fermentedYogurt.endpoints.onSync(setLastSync), [])

  const run = async (id: string, work: () => Promise<void>) => {
    setBusy(id)
    try {
      await work()
      await reload()
    } catch (e) {
      console.warn('endpoint action failed', e)
    } finally {
      setBusy(undefined)
    }
  }

  const test = (site: EndpointConfig) => run(site.id, async () => {
    const r = await window.fermentedYogurt.endpoints.test(site.id)
    setSaid(previous => [...(previous ?? []).filter(row => row.id !== site.id), { id: site.id, ok: r.ok, text: r.ok ? t('The endpoint answers.') : t('The endpoint did not answer: {error}', { error: r.error }) }])
  })

  const add = () => run('new', async () => {
    const r = await window.fermentedYogurt.endpoints.add(form)
    if (r.ok) {
      setForm(emptyForm())
      setAdding(false)
    } else {
      setSaid(previous => [...(previous ?? []), { id: 'new', ok: false, text: t('The endpoint could not be added.') }])
    }
  })

  const remove = (site: EndpointConfig) => run(site.id, async () => {
    await window.fermentedYogurt.endpoints.remove(site.id)
  })

  const activate = (site: EndpointConfig) => run(site.id, async () => {
    await window.fermentedYogurt.endpoints.activate(site.id)
  })

  const sync = () => run('sync', async () => {
    setLastSync(await window.fermentedYogurt.endpoints.sync())
  })

  /** What the last round of syncing did, in one line. */
  const syncLine = (): string => {
    if (!lastSync) return ''
    if (lastSync.note) return t('Nothing was synced: {note}', { note: lastSync.note })
    return t('Last sync: {pushed} sent, {pulled} received.', { pushed: lastSync.pushed, pulled: lastSync.pulled })
  }

  const set = <K extends keyof EndpointInput>(key: K, value: EndpointInput[K]) => setForm(f => ({ ...f, [key]: value }))
  const saidFor = (id: string) => said?.find(row => row.id === id)

  return (
    <>
      <h2 className="settings-section-heading">{t('Endpoints')}</h2>
      <div className="settings-group" data-testid="endpoints">
        <p className="settings-description" style={{ padding: '14px 20px 0' }}>{t('Copy your meetings to another place: a folder on this computer, a WebDAV server or an S3 bucket. Your meetings stay here; the copy is yours.')}</p>
        <div className="settings-row" data-testid="endpoint-sync-row">
          <div className="settings-row-copy">
            <span className="settings-label">{t('Sync now')}</span>
            <p className="settings-description" data-testid="endpoints-sync-status">{syncLine()}</p>
          </div>
          <div className="settings-row-actions">
            <button className="ghost-btn" data-testid="endpoint-sync" disabled={busy === 'sync'} onClick={() => void sync()}>{busy === 'sync' ? t('Syncing…') : t('Sync now')}</button>
          </div>
        </div>
        {(state?.sites ?? []).map(site => (
          <div key={site.id} className="settings-row" data-testid={`endpoint-${site.kind}`}>
            <div className="settings-row-copy">
              <span className="settings-label">{site.label}</span>
              <p className="settings-description settings-path">{site.target}</p>
              {saidFor(site.id) && <p className="settings-description" data-kind={saidFor(site.id)!.ok ? 'ok' : 'error'}>{saidFor(site.id)!.text}</p>}
            </div>
            <div className="settings-row-actions">
              {state?.activeId === site.id
                ? <span className="settings-permission-status" data-testid="endpoint-in-use">{t('In use')}</span>
                : <button className="ghost-btn" data-testid="endpoint-activate" disabled={busy === site.id} onClick={() => void activate(site)}>{t('Use this endpoint')}</button>}
              <button className="ghost-btn" data-testid="endpoint-test" disabled={busy === site.id} onClick={() => void test(site)}>{busy === site.id ? t('Checking…') : t('Test connection')}</button>
              <button className="ghost-btn" data-testid="endpoint-remove" disabled={busy === site.id} onClick={() => void remove(site)}>{t('Remove')}</button>
            </div>
          </div>
        ))}
        {adding ? (
          <div className="settings-row" data-testid="endpoint-form">
            <div className="settings-row-copy">
              <label className="settings-label" htmlFor="endpoint-kind">{t('Kind')}</label>
              <select id="endpoint-kind" className="settings-select" value={form.kind} onChange={e => set('kind', e.target.value as EndpointKind)}>
                {KINDS.map(k => <option key={k.id} value={k.id}>{k.label()}</option>)}
              </select>
              <label className="settings-label" htmlFor="endpoint-label">{t('Name')}</label>
              <input id="endpoint-label" className="settings-name-field" value={form.label} placeholder={t('Name')} onChange={e => set('label', e.target.value)} />
              <label className="settings-label" htmlFor="endpoint-target">{form.kind === 'local' ? t('Folder') : t('Address')}</label>
              <input id="endpoint-target" className="settings-name-field" value={form.target} placeholder={form.kind === 'local' ? '/path/to/folder' : 'https://'} onChange={e => set('target', e.target.value)} />
              {form.kind !== 'local' && <>
                <label className="settings-label" htmlFor="endpoint-username">{form.kind === 's3' ? t('Access key') : t('User name')}</label>
                <input id="endpoint-username" className="settings-name-field" value={form.username ?? ''} onChange={e => set('username', e.target.value)} />
                <label className="settings-label" htmlFor="endpoint-password">{form.kind === 's3' ? t('Secret key') : t('Password')}</label>
                <input id="endpoint-password" type="password" className="settings-name-field" value={form.kind === 's3' ? form.secretKey ?? '' : form.password ?? ''} onChange={e => set(form.kind === 's3' ? 'secretKey' : 'password', e.target.value)} />
              </>}
              {form.kind === 's3' && <>
                <label className="settings-label" htmlFor="endpoint-bucket">{t('Bucket')}</label>
                <input id="endpoint-bucket" className="settings-name-field" value={form.bucket ?? ''} onChange={e => set('bucket', e.target.value)} />
                <label className="settings-label" htmlFor="endpoint-region">{t('Region')}</label>
                <input id="endpoint-region" className="settings-name-field" value={form.region ?? ''} placeholder="us-east-1" onChange={e => set('region', e.target.value)} />
              </>}
              {saidFor('new') && <p className="settings-description">{saidFor('new')!.text}</p>}
            </div>
            <div className="settings-row-actions">
              <button className="workspace-button" data-testid="endpoint-add" disabled={busy === 'new'} onClick={() => void add()}>{t('Add endpoint')}</button>
              <button className="ghost-btn" onClick={() => setAdding(false)}>{t('Cancel')}</button>
            </div>
          </div>
        ) : (
          <div className="settings-row">
            <div className="settings-row-copy">
              <span className="settings-label">{t('Add an endpoint')}</span>
              <p className="settings-description">{t('Meetings are copied to the endpoint in use. The copy never replaces what is on this computer.')}</p>
            </div>
            <div className="settings-row-actions">
              <button className="workspace-button" data-testid="endpoint-add-open" onClick={() => setAdding(true)}><Plus size={14} aria-hidden="true" />{t('Add endpoint')}</button>
            </div>
          </div>
        )}
        {busy && <p className="settings-description" data-testid="endpoints-busy"><Loader size={12} aria-hidden="true" /> {t('Working…')}</p>}
        {state?.sites.some(site => state.activeId === site.id) && (
          <p className="settings-description" data-testid="endpoints-active">
            <Check size={12} aria-hidden="true" /> {t('Meetings are copied to the endpoint in use.')}
          </p>
        )}
      </div>
    </>
  )
}
