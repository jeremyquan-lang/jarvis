import { lookup } from 'node:dns/promises';
import { setHostLookup } from './reader-core.mjs';

// The Node server checks host names with the system DNS resolver.
setHostLookup((host) => lookup(host, { all: true, verbatim: true }));

export * from './reader-core.mjs';
