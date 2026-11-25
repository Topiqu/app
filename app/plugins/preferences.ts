export default defineNuxtPlugin({
  name: 'preferences',
  dependsOn: ['auth', 'i18n:plugin'],
  setup(nuxtApp) {
    const { data } = useAuth()
    const preferences = usePreferenceCookies()
    const colorMode = useColorMode()
    const localTheme = useCookie<string | null>('topiqu-color-mode', {
      path: '/',
      sameSite: 'lax',
      secure: useRequestURL().protocol === 'https:',
      maxAge: 31_536_000,
    })
    // On mount the colour-mode module resets its state to what its inline script read from the cookie. Putting
    // the preference back in the same tick is no change to its watcher, so the value and the class would keep the
    // cookie's theme while the account says another: set the value and the class here as well.
    const paint = (theme: 'light' | 'dark') => {
      if (colorMode.forced) return
      ;(colorMode as { value: string }).value = theme
      const classes = document.documentElement.classList
      if (classes.contains(theme)) return
      classes.remove(theme === 'dark' ? 'light' : 'dark')
      classes.add(theme)
    }
    const apply = () => {
      const language = data.value?.user.language ?? preferences.language.value
      const theme = data.value?.user.theme ?? preferences.theme.value
      if (isPreferenceLanguage(language)) {
        preferences.language.value = language
        // Explicit locale-prefixed links keep their language; root visits use this preference.
        nuxtApp.$i18n.setLocaleCookie(language)
      }
      if (isPreferenceTheme(theme)) {
        preferences.theme.value = theme
        localTheme.value = theme
        colorMode.preference = theme
        if (import.meta.client) paint(theme)
      }
    }
    apply()
    if (import.meta.client) {
      nuxtApp.hook('app:mounted', () => {
        if (
          !data.value?.user.theme &&
          !preferences.theme.value &&
          (!localTheme.value || localTheme.value === 'system')
        ) {
          try {
            const legacyTheme = localStorage.getItem('topiqu-color-mode')
            if (isPreferenceTheme(legacyTheme)) preferences.theme.value = legacyTheme
          } catch {
            // Storage may be unavailable in private browsing; the system preference still works.
          }
        }
        apply()
      })
      watch(() => [data.value?.user.language, data.value?.user.theme], apply)
    }
  },
})
