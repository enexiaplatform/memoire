// Keep the frozen founder launcher's port and browser data separate.
process.argv.push('--beta-candidate', '--system-chrome');
await import('./open-founder-rehearsal.mjs');
