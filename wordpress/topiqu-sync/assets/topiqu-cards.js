/*
 * Refreshes Topiqu product cards on a page that shows a copy of an article: today's name, price
 * and link, and a plain link once the shop no longer sells the product. Without this script the
 * card stays as it was exported. The same file ships in the Topiqu Sync WordPress plugin.
 */
;(function () {
  if (window.topiquCards) return
  window.topiquCards = true

  var UTM = ['utm_source', 'utm_medium', 'utm_campaign']

  // The shop's link may have moved; the campaign the export gave the old one stays.
  function linkTo(url, previous) {
    try {
      var next = new URL(url)
      var old = new URL(previous)
      UTM.forEach(function (name) {
        var value = old.searchParams.get(name)
        if (value && !next.searchParams.has(name)) next.searchParams.set(name, value)
      })
      return next.href
    } catch (error) {
      return url
    }
  }

  function refresh(card, product) {
    var link = card.querySelector('a[href]')
    var name = card.querySelector('[data-topiqu-name]')
    if (!link || !name) return

    if (!product) {
      var plain = document.createElement('p')
      link.textContent = name.textContent
      plain.appendChild(link)
      card.replaceWith(plain)
      return
    }

    if (product.url.slice(0, 8).toLowerCase() !== 'https://') return
    name.textContent = product.name
    link.href = linkTo(product.url, link.href)
    var image = card.querySelector('img')
    if (image && product.image) image.src = product.image

    var price = card.querySelector('[data-topiqu-price]')
    if (!product.price) {
      if (price) price.remove()
    } else if (price) {
      price.textContent = product.price
    } else {
      price = document.createElement('p')
      price.setAttribute('data-topiqu-price', '')
      price.textContent = product.price
      name.parentNode.after(price)
    }
  }

  function load(host, cards) {
    var ids = cards.map(function (card) {
      return card.getAttribute('data-topiqu-product')
    })
    var query =
      '?ids=' +
      encodeURIComponent(ids.join(',')) +
      '&lang=' +
      encodeURIComponent(cards[0].getAttribute('data-topiqu-lang') || '')
    fetch('https://' + host + '/embed/products' + query)
      .then(function (response) {
        return response.ok ? response.json() : null
      })
      .then(function (data) {
        if (!data || !data.products) return
        cards.forEach(function (card) {
          refresh(card, data.products[card.getAttribute('data-topiqu-product')])
        })
      })
      .catch(function () {
        /* The exported card stays. */
      })
  }

  function run() {
    var byHost = {}
    document.querySelectorAll('[data-topiqu-product][data-topiqu-host]').forEach(function (card) {
      var host = card.getAttribute('data-topiqu-host')
      if (!/^[a-z0-9.-]+(:\d+)?$/i.test(host)) return
      ;(byHost[host] = byHost[host] || []).push(card)
    })
    // One answer covers 50 products; a card it does not name counts as gone, so never ask for more.
    Object.keys(byHost).forEach(function (host) {
      for (var start = 0; start < byHost[host].length; start += 50) load(host, byHost[host].slice(start, start + 50))
    })
  }

  document.addEventListener('click', function (event) {
    var link = event.target && event.target.closest ? event.target.closest('[data-topiqu-product] a[href]') : null
    var card = link && link.closest('[data-topiqu-product]')
    var host = card && card.getAttribute('data-topiqu-host')
    if (!host || !/^[a-z0-9.-]+(:\d+)?$/i.test(host) || !navigator.sendBeacon) return
    navigator.sendBeacon(
      'https://' + host + '/embed/click',
      JSON.stringify({
        article: card.getAttribute('data-topiqu-from'),
        product: card.getAttribute('data-topiqu-product'),
      }),
    )
  })

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run)
  else run()
})()
