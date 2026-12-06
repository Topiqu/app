export default defineMonitoredTask({
  meta: {
    name: 'external-publication-import',
    description: 'Resume bounded, tenant-scoped external publication imports',
  },
  async run() {
    return { result: await drainExternalImports() }
  },
})
