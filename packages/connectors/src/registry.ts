import type { AnyAdapter, AdapterKind, Capability } from "./types.js";

/** Central registry: add a new integration by registering one adapter. */
export class AdapterRegistry {
  private adapters = new Map<string, AnyAdapter>();

  register(adapter: AnyAdapter): this {
    if (this.adapters.has(adapter.meta.id)) {
      throw new Error(`Adapter "${adapter.meta.id}" already registered`);
    }
    this.adapters.set(adapter.meta.id, adapter);
    return this;
  }

  get<T extends AnyAdapter = AnyAdapter>(id: string): T {
    const a = this.adapters.get(id);
    if (!a) throw new Error(`Unknown adapter "${id}"`);
    return a as T;
  }

  list(filter?: { kind?: AdapterKind; capability?: Capability }) {
    return [...this.adapters.values()]
      .filter((a) => !filter?.kind || a.meta.kind === filter.kind)
      .filter((a) => !filter?.capability || a.meta.capabilities.includes(filter.capability))
      .map((a) => a.meta);
  }
}
