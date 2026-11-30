const RETENTION_DAYS = 30

export default defineMonitoredTask({
  meta: {
    name: 'webhook-deliver',
    description:
      'Fan out stranded events, send due webhook deliveries with retries, prune deliveries after 30 days and events after 90',
  },
  async run() {
    const stranded = await fanOutStrandedEvents()
    const result = await deliverDueWebhooks()
    const pruned = await prisma.webhookDelivery.deleteMany({
      where: {
        status: { in: ['SUCCEEDED', 'FAILED'] },
        createdAt: { lt: new Date(Date.now() - RETENTION_DAYS * 86_400_000) },
      },
    })
    const prunedEvents = await pruneEvents()
    return { result: { ...result, stranded, pruned: pruned.count, prunedEvents } }
  },
})
