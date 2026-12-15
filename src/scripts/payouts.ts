import { paymentTotals, timeline } from '../lib/payouts/history'
import { Engine, testAccounts } from '../lib/payouts/engine'
import {
  markets,
  type Country,
  type Recipient,
  type Currency,
  type OutboundPayment,
  type OutboundPaymentQuote,
} from '../lib/payouts/types'
import { createQuote, arrival, type Side } from '../lib/payouts/quote'
import { fxBps, rate } from '../lib/payouts/fx'
import { dictionaries } from '../lib/payouts/i18n'

const el = (id: string) => document.getElementById(id)!
const dialog = document.querySelector('dialog')!
const escape = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
const url = new URL(location.href)
const query = url.searchParams.get('lang')
let lang: keyof typeof dictionaries =
  query === 'es' || query === 'en'
    ? query
    : navigator.language.startsWith('es')
      ? 'es'
      : 'en'
let t = dictionaries.en
const locale = () => (lang === 'es' ? 'es-ES' : 'en-US')
const number = (n: number) =>
  new Intl.NumberFormat(locale(), { maximumFractionDigits: 4 }).format(n)
const cash = (v: number, c: Currency = 'USD') =>
  new Intl.NumberFormat(locale(), {
    style: 'currency',
    currency: c,
    currencyDisplay: 'code',
  }).format(v / 100)
const date = (s: string) =>
  new Intl.DateTimeFormat(locale(), {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(s))
const button = (id: string, label: string, cls = '') =>
  `<button id="${id}" class="${cls}">${label}</button>`
const line = (a: string, b: string) =>
  `<div class="pair"><span>${a}</span><strong>${b}</strong></div>`
const announce = (message: string) => (el('live').textContent = message)
let engine = new Engine(Date.now()),
  speed = 1
let includeReturn = true
let demoPrepared = false
const defaults = ['42500', '1850', '126300', '3200', '2750']
const selected = new Map<number, { value: string; side: Side }>()
function select(i: number) {
  selected.set(i, { value: defaults[i] ?? '1000', side: 'credited' })
}
select(0)
const fees = new Map<string, number>()
const feeOf = (p: OutboundPayment) => fees.get(p.id) ?? 0
function metrics() {
  const b = engine.financialAccount.balance
  const totals = paymentTotals(engine.payments, fees)
  const previous = Array.from(
    el('metrics').querySelectorAll('b'),
    (node) => node.textContent,
  )
  const stat = (label: string, value: string) =>
    `<div><span>${label}</span><b>${value}</b></div>`
  el('metrics').innerHTML =
    `<div><span>${t.balance} · ${t.available}</span><b>${cash(b.available.usd.value)}</b><code>${engine.financialAccount.id}</code></div>
 <div><span>${t.flight} · ${totals.processing}</span><b>${cash(b.outbound_pending.usd.value)}</b><small>${t.held}</small></div>
 ${stat(t.paid + ' · ' + totals.posted, cash(totals.paid))}
 ${stat(t.fees, cash(totals.fees))}`
  el('metrics')
    .querySelectorAll('b')
    .forEach((node, i) => {
      if (previous[i] && previous[i] !== node.textContent)
        node.classList.add('changed')
    })
}
function suppliers() {
  el('suppliers').innerHTML =
    `<div class="bar"><h2>${t.suppliers}</h2>${button('add', '+ ' + t.add)}</div>` +
    engine.recipients
      .map((r, i) => {
        const c = r.identity.country,
          [currency, rail, flag] = markets[c],
          m = engine.method(r)
        return `<div class="supplier"><label><input type="checkbox" id="check${i}" ${selected.has(i) ? 'checked' : ''} ${m ? '' : 'disabled'}><span class="flag">${flag}</span><span><strong>${escape(r.display_name)}</strong><small>${t[c]} · ${currency} · ${rail}${m ? ' · ••' + escape(m.last4) : ''}</small></span></label>
 ${m ? `<span class="badge posted">${t.active}</span>` : button('setup' + i, t.pending + ' ↗', 'pending')}</div>`
      })
      .join('')
  el('add').onclick = () => addSupplier()
  engine.recipients.forEach((r, i) => {
    if (engine.method(r))
      el('check' + i).onchange = () => {
        if (selected.has(i)) selected.delete(i)
        else select(i)
        compose()
      }
    else el('setup' + i).onclick = () => host(r, 'setup' + i)
  })
}
function compose() {
  el('composer').innerHTML =
    `<div class="bar"><h2>${t.pay}</h2>${button('demo', '↗ ' + t.demo, 'demo')}</div>
 <label class="return-option"><input type="checkbox" id="includeReturn" ${includeReturn ? 'checked' : ''}>${t.includeReturn}</label>
 <div class="quotes">${
   [...selected]
     .map(([i, item]) => {
       const r = engine.recipients[i],
         [c, , flag] = markets[r.identity.country]
       return `<article><strong>${flag} &nbsp;${escape(r.display_name)}</strong>
 <div class="fields"><select id="side${i}" aria-label="${t.side} · ${escape(r.display_name)}"><option value="credited">${t.receive} (${c})</option><option value="debited" ${item.side === 'debited' ? 'selected' : ''}>${t.send} (USD)</option></select>
 <input id="value${i}" aria-label="${t.amount} · ${escape(r.display_name)}" inputmode="decimal" maxlength="14" value="${escape(item.value)}"></div>
 <div id="quote${i}"></div></article>`
     })
     .join('') || t.choose
 }</div><div id="summary"></div><div role="alert" id="errors"></div>
 ${button('send', '', 'primary')}<small>${t.shortcut}</small>`
  const option = el('includeReturn') as HTMLInputElement
  option.onchange = () => {
    includeReturn = option.checked
    if (demoPrepared) {
      engine.setDemoReturn(includeReturn)
      suppliers()
      quotes()
    }
  }
  el('demo').onclick = () => {
    selected.clear()
    demoPrepared = true
    engine.prepareDemoBatch(includeReturn).forEach((_, i) => select(i))
    suppliers()
    compose()
    historyPanels()
    el('demo').focus()
  }
  selected.forEach((item, i) => {
    el('side' + i).onchange = (e) => {
      const input = el('value' + i) as HTMLInputElement
      const c = markets[engine.recipients[i].identity.country][0]
      const next = (e.target as HTMLSelectElement).value as Side
      const value = Number(item.value.replace(',', '.'))
      if (Number.isFinite(value) && value > 0) {
        const converted = next === 'debited' ? value / rate(c) : value * rate(c)
        input.value = item.value = converted
          .toFixed(2)
          .replace('.', lang === 'es' ? ',' : '.')
      }
      item.side = next
      quotes()
    }
    el('value' + i).oninput = (e) => {
      item.value = (e.target as HTMLInputElement).value
      quotes()
    }
  })
  quotes()
  el('send').onclick = send
}
function quotes() {
  const list: OutboundPaymentQuote[] = []
  selected.forEach(({ value, side }, i) => {
    const recipient = engine.recipients[i],
      payoutMethod = engine.method(recipient)!,
      c = payoutMethod.currency
    const target = el('quote' + i)
    try {
      const amount = /^\d+([.,]\d{0,2})?$/.test(value)
        ? Math.round(Number(value.replace(',', '.')) * 100)
        : 0
      const q = createQuote({
        financialAccount: engine.financialAccount,
        recipient,
        payoutMethod,
        amount,
        amountSide: side,
        now: engine.now,
      })
      list.push(q)
      const [fx, fee] = q.estimated_fees.map((f) => f.amount.value)
      target.innerHTML =
        line(t.rate, `1 USD = ${number(rate(c))} ${c}`) +
        line(t.gets, cash(q.to.credited.value, c)) +
        line(t.converted, cash(q.from.debited.value - fx - fee)) +
        line(t.fx + ' (' + number(fxBps('USD', c) / 100) + '%)', cash(fx)) +
        line(t.fee + (c === 'USD' ? ' · ' + t.allowance : ''), cash(fee)) +
        line(t.arrival, date(arrival(engine.now))) +
        `<div class="total">${line(t.total, cash(q.from.debited.value))}</div>`
    } catch {
      target.textContent = t.invalid
    }
  })
  el('errors').textContent = ''
  const send = el('send') as HTMLButtonElement
  send.disabled = !list.length || list.length !== selected.size
  send.textContent =
    (selected.size > 1 ? t.many + ' (' + selected.size + ')' : t.one) + ' →'
  el('summary').innerHTML =
    selected.size > 1 && !send.disabled
      ? line(
          t.batchTotal,
          cash(list.reduce((s, q) => s + q.from.debited.value, 0)),
        )
      : ''
  return list
}
function send() {
  const list = quotes(),
    ids = [...selected.keys()]
  const results = list.length === 1 ? single(list[0]) : engine.createBatch(list)
  const errors: string[] = []
  results.forEach((result, i) => {
    if (result.payment) {
      fees.set(
        result.payment.id,
        list[i].estimated_fees.reduce((s, f) => s + f.amount.value, 0),
      )
      selected.delete(ids[i])
    } else
      errors.push(
        engine.recipients[ids[i]].display_name +
          ' · ' +
          (result.error === 'inactive'
            ? t.inactive
            : result.error === 'insufficient'
              ? t.insufficient
              : t.invalid),
      )
  })
  if (demoPrepared && !selected.has(2)) {
    engine.setDemoReturn(false)
    demoPrepared = false
  }
  suppliers()
  compose()
  historyPanels()
  el('errors').textContent = errors.join(' · ')
  if (!errors.length) {
    el('paymentTitle').focus({ preventScroll: true })
    el('payments').scrollIntoView({ block: 'start' })
  } else el('send').focus()
  announce(results.length - errors.length + ' · ' + t.processing)
}
function single(q: OutboundPaymentQuote): ReturnType<Engine['createBatch']> {
  try {
    return [{ payment: engine.createOutboundPayment(q) }]
  } catch (e) {
    return [{ error: e instanceof Error ? e.message : 'invalid' }]
  }
}
function historyPanels() {
  metrics()
  const opened = new Set(
    Array.from(document.querySelectorAll('details[open]'), (d) => d.id),
  )
  const focus = document.activeElement?.id
  el('payments').innerHTML =
    `<div class="bar"><h2 id="paymentTitle" tabindex="-1">${t.payments}</h2><div><button id="speed" aria-label="${t.speed} ${speed}×">${speed}×</button> ${button('reset', '↺ ' + t.reset)}</div></div>` +
    (engine.payments
      .map((p) => {
        const c =
          markets[
            engine.recipients.find((r) => r.id === p.to.recipient)!.identity
              .country
          ][0]
        const reason = p.status_details[p.status]?.reason
        return `<article><div class="bar"><strong>${escape(p.description)}</strong><span class="badge ${p.status}">${t[p.status]}</span></div>
 <b>${cash(p.from.debited.value)} → ${cash(p.to.credited.value, c)}</b>
 <small>${t.perPayment} ${cash(feeOf(p))}${reason ? ' · ' + t[reason as keyof typeof t] : ''}</small>
 <small>${t.arrival} · ${date(p.expected_arrival_date)}</small>
 <ol class="timeline">${timeline(p)
   .map(
     ({ status, at }) =>
       `<li>${t[status]}<time datetime="${at}">${new Date(at).toLocaleTimeString(locale(), { hourCycle: 'h23' })}</time></li>`,
   )
   .join('')}</ol>
 ${p.cancelable ? button('cancel' + p.id, t.cancel, 'cancel') : ''}
 <details id="json${p.id}" ${opened.has('json' + p.id) ? 'open' : ''}><summary id="toggle${p.id}">${p.id.slice(0, 9)}…${p.id.slice(-4)} · JSON</summary><pre>${escape(JSON.stringify(p, null, 2))}</pre></details></article>`
      })
      .join('') || `<small>${t.none}</small>`)
  el('speed').onclick = () => {
    speed = speed === 1 ? 4 : 1
    historyPanels()
  }
  el('reset').onclick = () => {
    engine = new Engine(Date.now())
    speed = 1
    includeReturn = true
    demoPrepared = false
    fees.clear()
    selected.clear()
    select(0)
    render()
    el('reset').focus()
  }
  for (const p of engine.payments)
    if (p.cancelable)
      el('cancel' + p.id).onclick = () => {
        engine.cancel(p.id)
        historyPanels()
        announce(t.canceled)
        el('toggle' + p.id).focus()
      }
  el('events').innerHTML =
    `<h2>${t.events}</h2><div>` +
    (engine.events
      .map(
        (e) =>
          `<article><small>${new Date(e.created).toLocaleTimeString(locale())} · ${e.id}</small><code>${e.type.replaceAll('.', '.<wbr>')}</code></article>`,
      )
      .join('') || `<small>${t.quiet}</small>`) +
    '</div>'
  if (focus && el(focus) && document.activeElement === document.body)
    el(focus).focus({ preventScroll: true })
}
let returnTo = 'add'
function modal(
  title: string,
  fields: string,
  submit: string,
  action: (data: FormData) => void,
) {
  dialog.innerHTML = `<form><div class="bar"><h2 id="heading">${title}</h2><button type="button" id="close" aria-label="${t.close}">×</button></div>${fields}<button class="primary">${submit} →</button></form>`
  el('close').onclick = () => dialog.close()
  dialog.querySelector('form')!.onsubmit = (e) => {
    e.preventDefault()
    action(new FormData(e.target as HTMLFormElement))
  }
  if (!dialog.open) dialog.showModal()
  dialog.querySelector('input')!.focus()
}
dialog.onclose = () => el(returnTo)?.focus()
function addSupplier() {
  returnTo = 'add'
  modal(
    t.add,
    `<small>${t.fake}</small><label>${t.name}<input name="name" required pattern=".*\\S.*" maxlength="64"></label><label>${t.email}<input name="email" required type="email"></label>
 <label>${t.country}<select name="country">${(Object.keys(markets) as Country[]).map((c) => `<option value="${c}">${t[c]} · ${markets[c][0]}</option>`).join('')}</select></label>`,
    t.next,
    (data) => {
      const r = engine.createRecipient(
        String(data.get('name')).trim(),
        String(data.get('email')),
        data.get('country') as Country,
      )
      suppliers()
      historyPanels()
      host(r, 'add')
    },
  )
}
function host(r: Recipient, origin: string) {
  returnTo = origin
  const c = r.identity.country
  const bank = {
    GB: [t.sort, '108800'],
    IN: ['IFSC', 'TEST0000001'],
    US: [t.routing, '000000000'],
    DE: null,
    MX: null,
  }[c]
  modal(
    t.host,
    `<strong>${escape(r.display_name)}</strong><code>${engine.createAccountLink(r).url}</code><small>${t.note}</small>
 ${bank ? `<label>${bank[0]}<input required value="${bank[1]}"></label>` : ''}
 <label>${c === 'DE' ? 'IBAN' : c === 'MX' ? 'CLABE' : t.account}<input required name="bank" pattern="[a-zA-Z0-9 ]*[0-9]{4}" value="${testAccounts[c]}"></label><small>${t.test}</small>`,
    t.finish,
    (data) => {
      engine.completeHostedOnboarding(r, String(data.get('bank')))
      const i = engine.recipients.indexOf(r)
      select(i)
      if (origin !== 'add') returnTo = 'check' + i
      suppliers()
      compose()
      historyPanels()
      dialog.close()
      announce(t.updated)
    },
  )
}
function render() {
  t = dictionaries[lang]
  document.documentElement.lang = lang
  el('mode').textContent = t.mode
  el('languages').setAttribute('role', 'group')
  el('languages').setAttribute('aria-label', t.language)
  el('languages').innerHTML = ['es', 'en']
    .map(
      (l) =>
        `<button id="${l}" lang="${l}" aria-pressed="${lang === l}">${l.toUpperCase()}</button>`,
    )
    .join('')
  for (const l of ['es', 'en'] as const)
    el(l).onclick = () => {
      lang = l
      url.searchParams.set('lang', l)
      history.replaceState(null, '', url)
      render()
      el(l).focus()
    }
  el('intro').innerHTML =
    `<div><h1 class="display">${t.product} <span>— ${t.title}</span></h1><p>${t.intro}</p></div><small>${t.by} <a href="https://github.com/serpean/stripe-sap-commerce-connector" target="_blank" rel="noopener">${t.connector} ↗</a></small>`
  el('foot').innerHTML =
    `${t.footer} <a href="https://docs.stripe.com/global-payouts">${t.docs} ↗</a>`
  suppliers()
  compose()
  historyPanels()
}
render()
let last = performance.now()
setInterval(() => {
  const now = performance.now(),
    before = engine.events.length
  engine.tick(engine.now + Math.round((now - last) * speed))
  last = now
  if (engine.events.length !== before) {
    historyPanels()
    announce(
      engine.payments
        .map(
          (p) =>
            p.description +
            ' · ' +
            (p.status_details.processing ? t.under_review : t[p.status]),
        )
        .join(', '),
    )
  }
}, 250)
