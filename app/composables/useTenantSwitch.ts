export const useTenantSwitch = () => {
  const { data: auth } = useAuth()
  const toast = useToast()
  const localePath = useLocalePath()
  const baseDomain = useRuntimeConfig().public.baseDomain
  const switching = shallowRef(false)

  const switchTenant = async (clientSiteId: string, path = localePath({ name: 'admin' })) => {
    if (switching.value) return
    if (clientSiteId === auth.value?.user.clientSiteId) {
      await navigateTo(path)
      return
    }
    switching.value = true
    try {
      const site = await $fetch<{ domain: string; domainVerified: boolean }, '/api/tenant/active'>(
        '/api/tenant/active',
        {
          method: 'POST',
          body: { clientSiteId },
        },
      )
      window.location.assign(tenantAdminUrl(site, window.location.href, path, baseDomain))
    } catch (error) {
      toast.add(errorToast(error, $t('common.tenant.switchFailed')))
    } finally {
      switching.value = false
    }
  }

  return { switchTenant, switching }
}
