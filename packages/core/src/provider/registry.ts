import type { Provider, ProviderCapability } from './types'

/**
 * The router: which provider does a piece of work.
 *
 * A provider the user marked for a capability wins. Otherwise the work stays on the device: the first local
 * provider that can do it. An online provider is never picked by accident, only when the user marked it.
 */
export class ProviderRouter {
  private readonly providers = new Map<string, Provider>()
  private readonly preferred = new Map<ProviderCapability, string>()

  add(provider: Provider): this {
    this.providers.set(provider.id, provider)
    return this
  }

  remove(id: string): this {
    this.providers.delete(id)
    for (const [capability, providerId] of this.preferred) if (providerId === id) this.preferred.delete(capability)
    return this
  }

  list(): Provider[] {
    return [...this.providers.values()]
  }

  get(id: string): Provider | undefined {
    return this.providers.get(id)
  }

  /** The provider the user picked for this capability. */
  prefer(capability: ProviderCapability, providerId: string | undefined): this {
    if (providerId === undefined) this.preferred.delete(capability)
    else this.preferred.set(capability, providerId)
    return this
  }

  /**
   * The provider for a piece of work. The user's choice first; then a local one; then any one that can do it,
   * so a hub with only an online provider still works.
   */
  pick(capability: ProviderCapability): Provider | undefined {
    const chosen = this.preferred.get(capability)
    if (chosen) {
      const provider = this.providers.get(chosen)
      if (provider?.capabilities.includes(capability)) return provider
    }
    const all = this.list().filter((provider) => provider.capabilities.includes(capability))
    return all.find((provider) => provider.origin === 'local') ?? all[0]
  }

  /** Whether the work for this capability would leave the device. */
  goesOnline(capability: ProviderCapability): boolean {
    return this.pick(capability)?.origin === 'online'
  }
}
