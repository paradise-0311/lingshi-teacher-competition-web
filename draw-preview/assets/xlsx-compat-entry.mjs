import { mountLegacy } from './legacy-draw-20261207-xlsx.js?v=20261207-xlsx-compat-r1';

// This entry owns navigation only. The legacy React app and the independent
// semifinal view are mounted in the same host, never at the same time.
const host = document.getElementById('root');
if (!host) throw new Error('抽签页面缺少显示区域。');

const navigation = document.createElement('nav');
navigation.className = 'stage-navigation';
navigation.setAttribute('aria-label', '比赛阶段');
const routes = [
  { id: 'draw', label: '初赛及其他轮次' },
  { id: 'one-semifinal', label: '一对一复赛' },
];
const links = routes.map(({ id, label }) => {
  const link = document.createElement('a');
  link.className = 'stage-tab';
  link.href = `#${id}`;
  link.textContent = label;
  navigation.append(link);
  return link;
});
host.before(navigation);

let generation = 0;
let queue = Promise.resolve();
let activeCleanup = null;
let activeRoute = null;
let stopped = false;

function currentRoute() {
  return location.hash === '#one-semifinal' ? 'one-semifinal' : 'draw';
}

function updateNavigation(route) {
  links.forEach((link, index) => {
    const selected = routes[index].id === route;
    if (selected) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
    link.classList.toggle('is-active', selected);
  });
}

async function clearActive() {
  const cleanup = activeCleanup;
  activeCleanup = null;
  activeRoute = null;
  try {
    if (cleanup) await cleanup();
  } finally {
    host.replaceChildren();
  }
}

function showFailure(error) {
  host.replaceChildren();
  const box = document.createElement('section');
  box.className = 'alert error stage-load-error';
  box.setAttribute('role', 'alert');
  const message = document.createElement('p');
  message.textContent = error instanceof Error ? error.message : '页面加载失败，请重试。';
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.textContent = '重新加载';
  retry.addEventListener('click', () => requestRoute(true), { once: true });
  box.append(message, retry);
  host.append(box);
}

function requestRoute(force = false) {
  if (stopped) return;
  const route = currentRoute();
  updateNavigation(route);
  const requestedGeneration = ++generation;

  // A later hash can arrive while mountSemifinal is awaiting a workbook or
  // module. Serializing cleanup and mounting prevents stale views overlapping.
  queue = queue.catch(() => {}).then(async () => {
    if (stopped || requestedGeneration !== generation) return;
    if (!force && activeRoute === route) return;
    try {
      await clearActive();
      if (stopped || requestedGeneration !== generation) return;
      host.setAttribute('aria-busy', 'true');
      let cleanup;
      if (route === 'one-semifinal') {
        const { mountSemifinal } = await import('./semifinal-page.mjs?v=20261210-tier-desc-r1');
        if (stopped || requestedGeneration !== generation) return;
        cleanup = await mountSemifinal(host);
      } else {
        cleanup = mountLegacy(host);
      }
      if (typeof cleanup !== 'function') {
        throw new Error('页面未提供清理函数，请重新加载。');
      }
      if (stopped || requestedGeneration !== generation) {
        await cleanup();
        host.replaceChildren();
        return;
      }
      activeCleanup = cleanup;
      activeRoute = route;
    } catch (error) {
      if (!stopped && requestedGeneration === generation) showFailure(error);
    } finally {
      host.removeAttribute('aria-busy');
    }
  });
}

function onHashChange() { requestRoute(); }
window.addEventListener('hashchange', onHashChange);

export async function disposeNavigation() {
  stopped = true;
  ++generation;
  window.removeEventListener('hashchange', onHashChange);
  await queue.catch(() => {});
  await clearActive();
  navigation.remove();
}

requestRoute();
