if (!process.env.TEST_DATABASE_URL) {
  console.error('Isi TEST_DATABASE_URL untuk database pengujian terpisah. Lihat README.md.');
  process.exit(1);
}
const subprocess = Bun.spawn([process.execPath, 'test', 'tests/integration'], {
  stdin: 'inherit',
  stdout: 'inherit',
  stderr: 'inherit',
});
process.exit(await subprocess.exited);
export {};
