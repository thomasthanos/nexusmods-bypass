import { repositoryUrl } from './lib.js';
import { ago, counted, number } from './text.js';

const REPOSITORY = 'https://github.com/thomasthanos/nexusmods-bypass';
const KINDS = { issue: ['Νέο issue', 'info'], pull: ['Νέο pull request', 'code'], discussion: ['Νέα συζήτηση', 'chat'], comment: ['Απάντηση', 'chat'], discussion_comment: ['Απάντηση', 'chat'] };

/** What other people wrote on GitHub, newest first, then what is still open there. */
export function mountGithub(root, ctx) {
  const { ui, params } = ctx;
  const { el, card, cardTitle, rows } = ui;
  const fresh = new Set();
  const news = el('div', 'stack'); const issues = el('div', 'stack'); const talks = el('div', 'stack');
  root.append(news, issues, talks);

  function renderNews(data) {
    const items = (data.items ?? []).filter((item) => repositoryUrl(item.url));
    const isNew = (item) => item.is_new || fresh.has(item.id);
    // The thread a notification was about comes first.
    if (params.id !== null) items.sort((a, b) => (b.number === params.id) - (a.number === params.id));
    const unread = items.filter(isNew).length;
    if (!items.length) return card(cardTitle('Μηνύματα'), ui.empty('Τίποτα νέο', data.last_success_at ? `Κοίταξα ${ago(data.last_success_at)}.` : 'Το κοιτάω κάθε 15 λεπτά.', 'chat'));
    return card(cardTitle('Μηνύματα', unread ? counted(unread, 'νέο', 'νέα') : number(items.length), unread ? 'amber' : ''), rows(items.map((item) => {
      const [kind, icon] = KINDS[item.kind] ?? KINDS.comment;
      return ui.row({ key: item.id, icon, dot: isNew(item) ? 'amber' : '', title: `#${item.number} ${item.title}`, sub: `${kind} · ${item.author} · ${ago(item.created_at)}`, note: item.excerpt, href: repositoryUrl(item.url) });
    })), data.last_success_at ? el('p', 'hint', `Κοίταξα ${ago(data.last_success_at)}. Το κάνω κάθε 15 λεπτά.`) : null);
  }
  async function markRead(items) {
    const ids = items.filter(({ is_new }) => is_new).map(({ id }) => id).slice(0, 100);
    if (!ids.length || !ctx.visible()) return;
    for (const id of ids) fresh.add(id);
    try { const result = await ctx.request('/github-activity/read', { method: 'POST', body: { ids } }); ctx.setBadge(result?.badge_count); ctx.changed(); }
    catch { /* They count as new until the next time. */ }
  }
  function openList(title, path, none) {
    return (data) => {
      const items = (Array.isArray(data?.items) ? data.items : []).filter((item) => Number.isSafeInteger(item?.number) && typeof item.title === 'string' && repositoryUrl(`${REPOSITORY}/${path}/${item.number}`))
        .sort((a, b) => (Date.parse(b.updated_at) || 0) - (Date.parse(a.updated_at) || 0));
      return card(cardTitle(title, data.truncated ? `${items.length}+` : number(items.length)), items.length ? rows(items.map((item) => ui.row({ key: `${path}-${item.number}`, title: item.title,
        sub: [`#${item.number}`, ago(item.updated_at), item.comments ? counted(item.comments, 'απάντηση', 'απαντήσεις') : ''].filter(Boolean).join(' · '), href: `${REPOSITORY}/${path}/${item.number}` }))) : el('p', 'hint', none));
    };
  }
  const loaders = [
    ctx.loader(news, () => ctx.request('/github-activity'), (data) => { void markRead(data.items ?? []); return renderNews(data); }),
    ctx.loader(issues, () => ctx.request('/github-issues'), openList('Ανοιχτά issues', 'issues', 'Κανένα ανοιχτό issue.')),
    ctx.loader(talks, () => ctx.request('/github-discussions'), openList('Συζητήσεις', 'discussions', 'Καμία συζήτηση.'))
  ];
  for (const load of loaders) void load();
  return { refresh: () => loaders[0]() };
}
