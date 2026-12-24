import { DESIGNS } from './config.js?v=33-develop-merge';

// 商品の選択は既存ボタンへ委譲し、マスク・耳・腕で状態を二重管理しない。
export function createCameraShop({ doc = document, onSelect = () => {} } = {}) {
  const $ = id => doc.getElementById(id);
  const categories = ['arms', 'eyes', 'mask', 'head'];
  let category = 'arms', focused = 0, signature = '', available = false, phase = 'select';
  let entries = [], lastFeedback = '', feedbackUntil = 0;
  let lastGestureEvent = '-';
  const button = selector => doc.querySelector(selector);
  const entry = (id, name, image, selector, active, detail = '') => ({ id, name, image, selector, active, detail });
  function catalogue() {
    if (category === 'arms') return Object.entries(DESIGNS).map(([id, d]) => entry(id, d.name, `./assets/shop/${id}.png`,
      `#cards [data-k="${id}"]`, button(`#cards [data-k="${id}"]`)?.classList.contains('sel'), d.desc));
    if (category === 'eyes') return [entry('off', 'EYES OFF', null, '#eyeMode [data-m="off"]', button('#eyeMode .sel')?.dataset.m === 'off', '目の装備を外す'),
      ...['lens', 'cyber'].map(id => entry(id, id === 'lens' ? 'OPTICAL LENS' : 'CYBER EYES', null,
        `#eyeMode [data-m="${id}"]`, button('#eyeMode .sel')?.dataset.m === id, '視線に追従する光学インプラント'))];
    const selector = category === 'mask' ? '#maskCards button' : '#headCards button';
    const wear = category === 'mask' ? $('maskOn') : $('ears');
    return [...doc.querySelectorAll(selector)].map(b => entry(b.dataset.mask ?? b.dataset.ear,
      b.querySelector('span').textContent, b.querySelector('img').getAttribute('src'),
      category === 'mask' ? `#maskCards [data-mask="${b.dataset.mask}"]` : `#headCards [data-ear="${b.dataset.ear}"]`,
      b.getAttribute('aria-pressed') === 'true' || b.classList.contains('sel'), category === 'mask' ? 'FACE-TRACKED ARMOR' : 'HEAD-TRACKED IMPLANT'))
      .concat(entry('off', 'REMOVE', null, category === 'mask' ? '#maskOn' : '#ears', !wear.checked, 'このカテゴリーの装備を外す'));
  }
  function paintFocus(scroll = false) {
    [...$('shopItems').children].forEach((b, i) => {
      b.classList.toggle('is-focused', i === focused);
      if (i === focused && scroll) b.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
    });
    const item = entries[focused];
    $('shopName').textContent = item?.name ?? '';
    $('shopCount').textContent = `${String(focused + 1).padStart(2, '0')} / ${String(entries.length).padStart(2, '0')}`;
    $('shopChoose').textContent = item?.active ? '選択済み' : 'このパーツを選ぶ';
    $('shopPrev').disabled = !available || focused === 0;
    $('shopNext').disabled = !available || focused >= entries.length - 1;
  }
  function refresh() {
    const selectedTab = button('#tabs .tab.sel');
    if (selectedTab && selectedTab.dataset.t !== category) { category = selectedTab.dataset.t; focused = 0; }
    entries = catalogue();
    focused = Math.min(focused, Math.max(0, entries.length - 1));
    const next = JSON.stringify([category, entries]);
    if (next !== signature) {
      signature = next;
      $('shopItems').replaceChildren(...entries.map((item, i) => {
        const b = doc.createElement('button');
        b.type = 'button'; b.className = 'shop-item'; b.dataset.shopItem = String(i);
        b.setAttribute('aria-pressed', String(Boolean(item.active)));
        const visual = doc.createElement(item.image ? 'img' : 'span');
        if (item.image) { visual.src = item.image; visual.alt = ''; }
        else { visual.className = 'shop-optic'; visual.textContent = item.id === 'off' ? '−' : '◎'; }
        const name = doc.createElement('strong'); name.textContent = item.name;
        const detail = doc.createElement('small'); detail.textContent = item.detail;
        const tag = doc.createElement('em'); tag.textContent = item.active ? 'SELECTED' : 'TRY ON';
        b.append(visual, name, detail, tag);
        b.onclick = () => { focused = i; choose(); };
        return b;
      }));
      doc.querySelectorAll('[data-shop-category]').forEach(b => {
        b.setAttribute('aria-pressed', String(b.dataset.shopCategory === category));
      });
    }
    $('shopChoose').disabled = !available;
    $('shopInstall').disabled = $('apply').disabled || !available;
    $('shopReset').disabled = !available;
    $('shopItems').querySelectorAll('button').forEach(b => { b.disabled = !available; });
    paintFocus();
  }
  function feedback(text, seconds = 1.1) {
    lastFeedback = text; feedbackUntil = performance.now() / 1000 + seconds;
    $('shopGestureStatus').textContent = text;
  }
  function choose() {
    if (!available || phase !== 'select') return;
    const item = entries[focused], target = item && button(item.selector);
    if (!target || target.disabled) return;
    if (target.type === 'checkbox') {
      target.checked = false; target.dispatchEvent(new Event('change', { bubbles: true }));
    } else target.click();
    refresh(); feedback(`${item.name} を試着しています`); onSelect();
  }
  function move(direction) {
    if (!available || phase !== 'select') return;
    const next = Math.max(0, Math.min(entries.length - 1, focused + direction));
    if (next === focused) { feedback(direction > 0 ? '最後のパーツです' : '最初のパーツです'); return; }
    focused = next;
    paintFocus(true); feedback(direction > 0 ? 'NEXT PART →' : '← PREVIOUS PART');
  }
  $('shopPrev').onclick = () => move(-1);
  $('shopNext').onclick = () => move(1);
  $('shopChoose').onclick = choose;
  $('gestureShop').addEventListener('keydown', e => {
    if (e.target.closest('input, select, textarea')) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault(); move(e.key === 'ArrowRight' ? 1 : -1);
    }
  });
  $('shopInstall').onclick = () => { $('apply').click(); refresh(); };
  $('shopReset').onclick = () => { $('reset').click(); focused = 0; refresh(); };
  doc.querySelectorAll('[data-shop-category]').forEach(b => {
    b.onclick = () => {
      button(`#tabs [data-t="${b.dataset.shopCategory}"]`).click();
      focused = 0; refresh(); paintFocus(true);
    };
  });
  function closeSettings() {
    doc.body.classList.remove('shop-settings-open'); $('shopSettings').setAttribute('aria-expanded', 'false');
  }
  $('shopSettings').onclick = () => {
    const open = doc.body.classList.toggle('shop-settings-open');
    $('shopSettings').setAttribute('aria-expanded', String(open));
    if (open) $('shopSettingsClose').focus();
  };
  $('shopSettingsClose').onclick = () => { closeSettings(); $('shopSettings').focus(); };
  doc.addEventListener('keydown', e => {
    if (e.key === 'Escape' && doc.body.classList.contains('shop-settings-open')) { closeSettings(); $('shopSettings').focus(); }
  });
  for (const type of ['click', 'change', 'input']) $('panel').addEventListener(type, () => queueMicrotask(refresh));
  const infoObserver = new MutationObserver(() => {
    $('shopBootState').textContent = $('info').textContent;
    $('shopBootState').hidden = !$('info').textContent;
  });
  infoObserver.observe($('info'), { childList: true, characterData: true, subtree: true });
  refresh();
  return {
    refresh,
    setState(nextPhase, ready) {
      phase = nextPhase; available = ready;
      $('gestureShop').hidden = phase !== 'select';
      if (phase !== 'select') closeSettings();
      refresh(); // 起動時に既存UIがボタンを有効化した後も、カメラ待機中は操作を止める
    },
    get active() { return phase === 'select' && available && $('storeIntro').hidden && !doc.body.classList.contains('shop-settings-open') && $('staffConfirm').hidden; },
    updateGesture({ event, progress, state }, target, now, sample, hands = [], diagnostics) {
      if (event) lastGestureEvent = event;
      $('shopInputDebug').textContent = `DETECTED: ${diagnostics?.detected ?? hands.length} / ACCEPTED: ${diagnostics?.accepted ?? hands.length} / CONTINUITY: ${diagnostics?.retained ?? 0} / FILTER: ${diagnostics?.reason ?? '-'} / HANDS: ${hands.length} / ${hands.map(h => `#${h.id} ${h.label ?? '?'} ${h.state} pinch:${h.sample.ratio.toFixed(2)} three:${h.sample.gatherRatio.toFixed(2)}`).join(' | ')} / last: ${lastGestureEvent}`;
      $('shopPinchProgress').style.setProperty('--progress', `${progress * 100}%`);
      if (event === 'browse-left' || event === 'browse-right') move(event === 'browse-left' ? -1 : 1);
      else if (event === 'select') {
        // ピンチで狙えるのはショップ内だけ。他の画面やスタッフ確認には送らない。
        if (target?.matches('#shopInstall, #shopReset, #shopPrev, #shopNext, [data-shop-category]') && !target.disabled) target.click();
        else choose();
      } else if (!lastFeedback || now > feedbackUntil) {
        const hints = { lost: '手を上げて、カメラに手のひらを向けてください', release: '指を離すと、次の操作ができます',
          loading: '手の追跡を準備中… マウスでも選べます', unavailable: '手の追跡を読み込めませんでした。マウスか指先カーソルで操作してください',
          browse: '親指・中指・薬指を合わせてキープ…', side: '手を体の左右へ少し離してください', conflict: '片手ずつ操作してください',
          ready: '親指・中指・薬指を合わせる：左手で前へ / 右手で次へ', pinch: 'PINCH TO SELECT…' };
        $('shopGestureStatus').textContent = hints[state] ?? hints.ready;
      }
    },
  };
}
