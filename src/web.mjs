const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => escapes[c]);
const money = v => 'R$ ' + (v / 100).toFixed(2).replace('.', ',');
const date = v => new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'UTC' }).format(new Date(v)) + ' UTC';
const eventUrl = id => '/organizer/events/' + encodeURIComponent(id);
const status = { draft: 'Rascunho', published: 'Publicado', cancelled: 'Cancelado',
  pending: 'Pendente', confirmed: 'Confirmado', declined: 'Recusado', refunded: 'Estornado' };
const action = (url, label) => `<form action="${url}" method="post"><button>${label}</button></form>`;

export function layout(title, account, content, message) {
  return `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Catraca · ${esc(title)}</title><style>body{font:1rem system-ui;max-width:55rem;margin:2rem auto;padding:0 1rem}nav{display:flex;align-items:center;gap:1rem;flex-wrap:wrap}label{display:block;margin:.5rem 0}article,section{border:1px solid #bbb;padding:1rem;margin:1rem 0}button{padding:.35rem .7rem}input{max-width:95%}dt{font-weight:bold}dd{margin:0 0 .6rem}</style>
<body><header><nav aria-label="Navegação"><a href="/">Vitrine</a>
${account ? `${esc(account.name)} ${account.role === 'organizer' ? '<a href="/organizer/events">Meus eventos</a>' : '<a href="/my-tickets">Meus ingressos</a>'} ${action('/logout','Sair')}` : '<a href="/login">Entrar</a> <a href="/signup">Criar conta</a>'}</nav></header>
<main><h1>${esc(title)}</h1>${message ? `<p role="status">${esc(message)}</p>` : ''}${content}</main></body></html>`;
}
export function authPage(signup) {
  return `<form method="post" action="${signup ? '/signup' : '/login'}">
${signup ? '<label>Nome <input name="name" autocomplete="name" maxlength="120" required></label>' : ''}
<label>E-mail <input type="email" name="email" autocomplete="email" required></label>
<label>Senha <input name="password" type="password" autocomplete="${signup ? 'new-password' : 'current-password'}" maxlength="256" required></label>
<button>${signup ? 'Criar conta' : 'Entrar'}</button></form>`;
}
export function catalog(events, account) {
  return events.length ? events.map(e => `<article><h2>${esc(e.name)}</h2>
<p>${esc(e.location)} · ${date(e.startsAt)} · ${money(e.priceCents)}</p>
${e.availableSeats === 0 ? '<p>Ingressos esgotados</p>' :
account?.role === 'participant' ? `<p>Vagas: ${e.availableSeats}</p>
<form method="post" action="/events/${encodeURIComponent(e.id)}/purchase">
<label>Cartão simulado <input name="cardNumber" value="4000000000000001" inputmode="numeric" pattern="[0-9]{16}" maxlength="16" autocomplete="off" required></label>
<p>Use apenas um cartão de teste. O final 0001 simula aprovação; 0002 simula recusa.</p><button>Comprar ingresso</button></form>` :
'<p>Entre com uma conta de participante para comprar.</p>'}</article>`).join('') : '<p>Nenhum evento publicado.</p>';
}
export function participantTickets(items) {
  return items.length ? `<p>Recarregue a página para atualizar a situação do pagamento.</p><ul>${items.map(t => `<li data-ticket-code="${esc(t.code)}"><strong>${esc(t.eventName)}</strong>: ${status[t.status]} · Código: <code>${esc(t.code)}</code></li>`).join('')}</ul>` : '<p>Você ainda não tem ingressos.</p>';
}
function eventForm(url, e, button) {
  return `<form method="post" action="${url}">
<label>Nome <input name="name" value="${esc(e?.name)}" required></label>
<label>Data e hora (UTC) <input type="datetime-local" name="startsAt" value="${esc(e?.startsAt?.slice(0, 16))}" required></label>
<label>Local <input name="location" value="${esc(e?.location)}" required></label>
<label>Lotação <input type="number" name="capacity" min="1" step="1" value="${esc(e?.capacity)}" required></label>
<label>Preço (R$) <input type="number" name="price" min="0.01" step="0.01" value="${e ? (e.priceCents / 100).toFixed(2) : ''}" required></label>
<button>${button}</button></form>`;
}
export function organizerList(events) {
  return `<ul>${events.map(e => `<li><a href="${eventUrl(e.id)}">${esc(e.name)}</a> · ${status[e.status]}</li>`).join('')}</ul>
<section><h2>Novo evento</h2>${eventForm('/organizer/events', null, 'Criar rascunho')}</section>`;
}
const labels = { confirmed: 'Confirmados', pending: 'Pendentes', checkedIn: 'Check-ins',
  availableSeats: 'Vagas disponíveis', revenueCents: 'Receita', refunded: 'Estornados' };
export function organizerEvent(e, stats) {
  const url = eventUrl(e.id);
  return `<p>${esc(e.location)} · ${date(e.startsAt)} · ${status[e.status]}</p>
<section><h2>Painel</h2><dl>${Object.entries(labels).map(([k, label]) => `<dt>${label}</dt><dd data-stat="${k}" data-value="${stats[k]}">${k === 'revenueCents' ? money(stats[k]) : stats[k]}</dd>`).join('')}</dl></section>
${e.status === 'cancelled' ? '<p>Evento cancelado</p>' : `<section><h2>Editar evento</h2>${eventForm(url + '/edit', e, 'Salvar alterações')}</section>
${e.status === 'draft' ? action(url + '/publish', 'Publicar evento') : `<section><h2>Check-in</h2><form method="post" action="${url}/check-in">
<label>Código do ingresso <input name="code" required></label><button>Registrar check-in</button></form></section>
<section><h2>Cancelar evento</h2><p>O cancelamento é irreversível.</p>${action(url + '/cancel', 'Cancelar evento')}</section>`}`}`;
}
