import { useEffect, useState } from 'react'
import { t } from '../../../shared/i18n'
import type { ProviderInput, ProviderState, ProviderView } from '../../../shared/types'
import { Check, Loader, Plus } from './Icons'

const emptyForm = (): ProviderInput => ({ label: '', baseUrl: '', apiKey: '', model: '' })

/** What the model server said when it was asked. */
type Said = { id: string; ok: boolean; text: string }

/**
 * Settings → Models: the model servers the person picked. Text (the notes, a question about a meeting) can go to
 * one of them; the transcript and the embeddings stay on this computer, because the search's vectors belong to the
 * model that made them. The local model stays the default: nothing goes out until it is picked here.
 */
export function Providers() {
  const [state, setState] = useState<ProviderState>()
  const [form, setForm] = useState<ProviderInput>(emptyForm())
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState<string>()
  const [said, setSaid] = useState<Said[]>()

  const reload = async () => setState(await window.fermentedYogurt.providers.list())
  useEffect(() => {
    void reload()
  }, [])

  const run = async (id: string, work: () => Promise<void>) => {
    setBusy(id)
    try {
      await work()
      await reload()
    } catch (e) {
      console.warn('provider action failed', e)
    } finally {
      setBusy(undefined)
    }
  }

  const test = (provider: ProviderView) => run(provider.id, async () => {
    const r = await window.fermentedYogurt.providers.test(provider.id)
    setSaid(previous => [...(previous ?? []).filter(row => row.id !== provider.id), { id: provider.id, ok: r.ok, text: r.ok ? t('The model answered.') : t('The model did not answer: {error}', { error: r.error }) }])
  })

  const add = () => run('new', async () => {
    const r = await window.fermentedYogurt.providers.save(form)
    if (r.ok) {
      setForm(emptyForm())
      setAdding(false)
    } else {
      setSaid(previous => [...(previous ?? []), { id: 'new', ok: false, text: t('The model server could not be added.') }])
    }
  })

  const remove = (provider: ProviderView) => run(provider.id, async () => {
    await window.fermentedYogurt.providers.remove(provider.id)
  })

  /** the model on this computer answers again */
  const useLocal = () => run('local', async () => {
    await window.fermentedYogurt.providers.prefer('chat', undefined)
  })

  /** text goes to this server from now on */
  const use = (provider: ProviderView) => run(provider.id, async () => {
    await window.fermentedYogurt.providers.prefer('chat', provider.id)
  })

  const set = <K extends keyof ProviderInput>(key: K, value: ProviderInput[K]) => setForm(f => ({ ...f, [key]: value }))
  const saidFor = (id: string) => said?.find(row => row.id === id)

  return (
    <>
      <h2 className="settings-section-heading">{t('Online models')}</h2>
      <div className="settings-group" data-testid="providers">
        <p className="settings-description" style={{ padding: '14px 20px 0' }}>{t('Text can go to a model server you choose. Transcripts and embeddings stay on this computer.')}</p>
        {(state?.providers ?? []).map(provider => (
          <div key={provider.id} className="settings-row" data-testid="provider">
            <div className="settings-row-copy">
              <span className="settings-label">{provider.label}</span>
              <p className="settings-description settings-path">{provider.model ? `${provider.baseUrl} · ${provider.model}` : provider.baseUrl}</p>
              {saidFor(provider.id) && <p className="settings-description" data-kind={saidFor(provider.id)!.ok ? 'ok' : 'error'}>{saidFor(provider.id)!.text}</p>}
            </div>
            <div className="settings-row-actions">
              {provider.inUse
                ? <span className="settings-permission-status" data-testid="provider-in-use">{t('In use for text')}</span>
                : <button className="ghost-btn" data-testid="provider-use" disabled={busy === provider.id} onClick={() => void use(provider)}>{t('Use this model for text')}</button>}
              <button className="ghost-btn" data-testid="provider-test" disabled={busy === provider.id} onClick={() => void test(provider)}>{busy === provider.id ? t('Checking…') : t('Test the connection')}</button>
              <button className="ghost-btn" data-testid="provider-remove" disabled={busy === provider.id} onClick={() => void remove(provider)}>{t('Remove')}</button>
            </div>
          </div>
        ))}
        {state?.textGoesOnline && (
          <div className="settings-row" data-testid="provider-local-row">
            <div className="settings-row-copy">
              <span className="settings-label">{t('The model on this computer')}</span>
              <p className="settings-description">{t('Text is written by {provider}.', { provider: state.textProvider })}</p>
            </div>
            <div className="settings-row-actions">
              <button className="ghost-btn" data-testid="provider-use-local" disabled={busy === 'local'} onClick={() => void useLocal()}>{t('Use the model on this computer')}</button>
            </div>
          </div>
        )}
        {adding ? (
          <div className="settings-row" data-testid="provider-form">
            <div className="settings-row-copy">
              <label className="settings-label" htmlFor="provider-label">{t('Name')}</label>
              <input id="provider-label" className="settings-name-field" value={form.label} placeholder={t('Name')} onChange={e => set('label', e.target.value)} />
              <label className="settings-label" htmlFor="provider-base">{t('Address')}</label>
              <input id="provider-base" className="settings-name-field" value={form.baseUrl} placeholder="https://api.openai.com/v1" onChange={e => set('baseUrl', e.target.value)} />
              <label className="settings-label" htmlFor="provider-key">{t('API key')}</label>
              <input id="provider-key" type="password" className="settings-name-field" value={form.apiKey ?? ''} onChange={e => set('apiKey', e.target.value)} />
              <label className="settings-label" htmlFor="provider-model">{t('Model name')}</label>
              <input id="provider-model" className="settings-name-field" value={form.model ?? ''} placeholder="gpt-4o-mini" onChange={e => set('model', e.target.value)} />
              {saidFor('new') && <p className="settings-description">{saidFor('new')!.text}</p>}
            </div>
            <div className="settings-row-actions">
              <button className="workspace-button" data-testid="provider-add" disabled={busy === 'new'} onClick={() => void add()}>{t('Add model server')}</button>
              <button className="ghost-btn" onClick={() => setAdding(false)}>{t('Cancel')}</button>
            </div>
          </div>
        ) : (
          <div className="settings-row">
            <div className="settings-row-copy">
              <span className="settings-label">{t('Add a model server')}</span>
              <p className="settings-description">{t('No model server yet. The notes are written on this computer.')}</p>
            </div>
            <div className="settings-row-actions">
              <button className="workspace-button" data-testid="provider-add-open" onClick={() => setAdding(true)}><Plus size={14} aria-hidden="true" />{t('Add model server')}</button>
            </div>
          </div>
        )}
        {busy && <p className="settings-description" data-testid="providers-busy"><Loader size={12} aria-hidden="true" /> {t('Working…')}</p>}
        {state?.textGoesOnline && (
          <p className="settings-description" data-testid="providers-online">
            <Check size={12} aria-hidden="true" /> {t('Text is written by {provider}.', { provider: state.textProvider })}
          </p>
        )}
      </div>
    </>
  )
}
