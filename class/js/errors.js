export function friendlyError(e) {
  const m = (e && (e.message || e.details)) || String(e || 'Something went wrong');
  return /Failed to fetch|NetworkError|Load failed/i.test(m) ? 'No internet connection. Check your Wi-Fi and try again.' : m;
}
