// Cloudflare bindings + private environment.
//
// SvelteKit 3 no longer passes `platform` to init(), so the Workers adapter's
// generated entry imports `env` from `cloudflare:workers`. The import is dynamic
// and guarded: on the Node build the module does not exist, the import throws,
// and the app falls back to $env/dynamic/private (and then to memory).
import type { Env } from './store';
import { env as dynamicEnv } from '$env/dynamic/private';

let cached: Env | null = null;

export async function getBindings(): Promise<Env> {
	if (cached) return cached;
	let workersEnv: Env = {};
	try {
		const mod = (await import(/* @vite-ignore */ 'cloudflare:workers')) as { env?: Env };
		workersEnv = mod.env || {};
	} catch {
		workersEnv = {};
	}
	cached = { ...(dynamicEnv as unknown as Env), ...workersEnv };
	return cached;
}
