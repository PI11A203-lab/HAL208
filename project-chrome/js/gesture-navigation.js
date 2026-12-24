// 来場者画面の共通操作。モーダルが開いたら、その画面だけを対象にする。
export function gestureScope({ phase, purchase = 'idle', intro = false, settings = false, staff = false, ready = true }) {
  if (!ready || staff || phase === 'equipping') return null;
  if (intro) return 'intro';
  if (purchase !== 'idle') return ['countdown', 'confirming'].includes(purchase) ? null : `purchase:${purchase}`;
  if (settings) return 'settings';
  return phase === 'select' ? 'shop' : phase === 'action' ? 'action' : null;
}

export function createGestureNavigation({ available = item => !item.disabled && !item.hidden, onChange = () => {} } = {}) {
  let scope = null, items = [], focused = null, moved = false;
  function paint(next) {
    if (focused !== next) { focused?.classList.remove('gesture-focus'); next?.classList.add('gesture-focus'); }
    focused = next;
    onChange(focused, focused ? items.indexOf(focused) + 1 : 0, items.length);
  }
  return {
    sync(nextScope, nextItems = []) {
      const filtered = nextItems.filter(available);
      if (scope !== nextScope) { scope = nextScope; moved = false; items = filtered; paint(items[0] ?? null); }
      else { items = filtered; paint(items.includes(focused) ? focused : items[0] ?? null); }
    },
    move(direction) {
      const index = items.indexOf(focused);
      if (!items.length) return;
      moved = true;
      paint(items[Math.max(0, Math.min(items.length - 1, index + direction))]);
    },
    select(pointed = null) {
      const target = !moved && items.includes(pointed) ? pointed : focused;
      if (!target || !items.includes(target) || !available(target)) return false;
      paint(target); target.click(); return true;
    },
    clear() { scope = null; items = []; moved = false; paint(null); },
    get focused() { return focused; },
  };
}
