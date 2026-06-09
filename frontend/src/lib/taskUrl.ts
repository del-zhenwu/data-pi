const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: string) {
  return UUID_RE.test(value);
}

export function getTaskIdFromUrl(): string | null {
  const raw = new URLSearchParams(window.location.search).get('task');
  if (!raw) return null;
  if (isUuid(raw)) return raw;
  if (/^\d+$/.test(raw) && Number(raw) > 0) return raw;
  return null;
}

export function setTaskIdInUrl(taskId: string | null, replace = false) {
  const url = new URL(window.location.href);
  if (taskId) {
    url.searchParams.set('task', taskId);
  } else {
    url.searchParams.delete('task');
  }
  const method = replace ? 'replaceState' : 'pushState';
  window.history[method]({}, '', url);
}

export function getTaskShareUrl(taskId: string) {
  const url = new URL(window.location.href);
  url.searchParams.set('task', taskId);
  return url.toString();
}

export function formatShortTaskId(taskId: string) {
  if (isUuid(taskId)) return taskId.slice(0, 8);
  return taskId;
}
