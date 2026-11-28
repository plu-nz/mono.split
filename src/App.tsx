import { createEffect, createMemo, createSignal, For, Show, onSettled } from 'solid-js';
import { Theme } from '@plunz/storybook';
import { useLocale, type Preference } from './locale';
import { detailedText, summaryText } from './summary';
import { DEFAULT_SERVICE_PERCENT, MAX_SERVICE_PERCENT, formatMoney, moneyFromDigits, percentOf, servicePercent, splitBill, type BillItem, type Participant } from './core';

type Stage = 'bill' | 'people' | 'split';
const STORAGE_KEY = 'plunz-split-draft-v1';
const newId = () => crypto.randomUUID();
const moneyInput = (cents: number) => (cents / 100).toFixed(2);

async function preparePhoto(file: File): Promise<File> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not prepare this photo.');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    if (!blob) throw new Error('Could not prepare this photo.');
    return new File([blob], 'receipt.jpg', { type: 'image/jpeg' });
  } finally { bitmap.close(); }
}

export default function App() {
  const { preference, t, changeLanguage } = useLocale();
  const [stage, setStage] = createSignal<Stage>('bill');
  const [items, setItems] = createSignal<BillItem[]>([]);
  const [people, setPeople] = createSignal<Participant[]>([]);
  const [scanNotice, setScanNotice] = createSignal(false);
  const [scanBusy, setScanBusy] = createSignal(false);
  const [scanError, setScanError] = createSignal('');
  const [scanWarnings, setScanWarnings] = createSignal<string[]>([]);
  const [copyStatus, setCopyStatus] = createSignal('');
  const [storageAvailable, setStorageAvailable] = createSignal(true);
  const [percent, setPercent] = createSignal(DEFAULT_SERVICE_PERCENT);
  const subtotal = (rows: Array<{ quantity: number; unitCents: number }>) => rows.reduce((sum, item) => sum + item.quantity * item.unitCents, 0);
  const service = createMemo(() => percentOf(subtotal(items()), percent()));
  const totals = createMemo(() => splitBill(items(), people(), service()));
  const isComplete = createMemo(() => items().length > 0 && people().length > 0 && totals().unassigned.length === 0 && !totals().serviceUnallocated);

  // The draft as last changed. A signal write shows on the next flush, so
  // every change is built from and saved through this copy, never from a
  // signal read right after writing it.
  const draft: { items: BillItem[]; people: Participant[]; servicePercent: number } = { items: [], people: [], servicePercent: DEFAULT_SERVICE_PERCENT };
  let loaded = false;
  // On touch screens the action dock hides while the keyboard is open so it
  // never covers the field being typed into.
  const [typing, setTyping] = createSignal(false);
  const isTextField = (el: Element | null) => el instanceof HTMLInputElement && el.type !== 'file' && el.type !== 'checkbox';
  const focusField = (id: string) => { const field = document.getElementById(id); field?.scrollIntoView({ block: 'center' }); field?.focus(); };

  // Keep an untouched default "Me" in the current interface language.
  createEffect(() => t('Me'), me => {
    if (!loaded || !draft.people.some(person => person.autoName && person.name !== me)) return;
    updatePeople(draft.people.map(person => person.autoName ? { ...person, name: me } : person));
  });

  // The content keeps exactly the dock's height free at the bottom, whatever the dock holds.
  let dock: HTMLDivElement | undefined;
  onSettled(() => {
    if (!dock || typeof ResizeObserver === 'undefined') return;
    const target = dock;
    const observer = new ResizeObserver(() => document.documentElement.style.setProperty('--dock-height', `${target.offsetHeight}px`));
    observer.observe(target);
    return () => observer.disconnect();
  });

  onSettled(() => {
    // Android can close the keyboard (back arrow) while the field keeps focus,
    // so the dock hides only while a text field is focused AND the visible
    // viewport is clearly shorter than the tallest one seen in this orientation.
    const coarse = matchMedia('(pointer: coarse)');
    const viewport = window.visualViewport;
    let fullHeight = 0;
    const update = () => {
      // Pinch zoom also shrinks the visual viewport; scale undoes it.
      const visible = viewport ? viewport.height * (viewport.scale || 1) : window.innerHeight;
      fullHeight = Math.max(fullHeight, window.innerHeight);
      const keyboardOpen = !viewport || visible < fullHeight - 150;
      setTyping(coarse.matches && isTextField(document.activeElement) && keyboardOpen);
    };
    const onOrientation = () => { fullHeight = 0; update(); };
    // focusout fires before the next field takes focus; wait for it to settle.
    const onFocusChange = () => queueMicrotask(update);
    document.addEventListener('focusin', onFocusChange);
    document.addEventListener('focusout', onFocusChange);
    viewport?.addEventListener('resize', update);
    window.addEventListener('orientationchange', onOrientation);
    update();
    return () => {
      document.removeEventListener('focusin', onFocusChange);
      document.removeEventListener('focusout', onFocusChange);
      viewport?.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', onOrientation);
    };
  });

  onSettled(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const saved = JSON.parse(raw) as { items?: unknown; people?: unknown; servicePercent?: unknown; serviceCents?: unknown; savedAt?: unknown };
        if (typeof saved.savedAt === 'number' && Date.now() - saved.savedAt < 7 * 24 * 60 * 60 * 1000 && Array.isArray(saved.items) && Array.isArray(saved.people)) {
          setRows(saved.items.filter(isBillItem));
          if (Number.isSafeInteger(saved.servicePercent) && Number(saved.servicePercent) >= 0 && Number(saved.servicePercent) <= MAX_SERVICE_PERCENT) setServicePercent(Number(saved.servicePercent));
          // Drafts saved before the percentage kept the service as an amount.
          else if (Number.isSafeInteger(saved.serviceCents)) setServicePercent(Math.min(MAX_SERVICE_PERCENT, servicePercent(Number(saved.serviceCents), subtotal(draft.items))));
          setParticipants(saved.people.filter(isParticipant).filter(person => person.name.trim()).map(person => person.autoName ? { ...person, name: t('Me') } : person));
        } else localStorage.removeItem(STORAGE_KEY);
      }
    } catch { setStorageAvailable(false); }
    if (draft.people.length === 0) setParticipants([selfParticipant()]);
    loaded = true;
  });

  const setRows = (next: BillItem[]) => { draft.items = next; setItems(next); };
  const setServicePercent = (next: number) => { draft.servicePercent = next; setPercent(next); };
  const updateServicePercent = (next: number) => { setServicePercent(next); persist(); };
  const setParticipants = (next: Participant[]) => { draft.people = next; setPeople(next); };
  const persist = () => {
    if (!loaded) return;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...draft, savedAt: Date.now() })); setStorageAvailable(true); }
    catch { setStorageAvailable(false); }
  };
  const updateItems = (next: BillItem[]) => { setRows(next); persist(); };
  const updatePeople = (next: Participant[]) => { setParticipants(next); persist(); };
  const patchItem = (id: string, patch: Partial<BillItem>) => updateItems(draft.items.map(item => item.id === id ? { ...item, ...patch } : item));
  // Any edit makes the name the user's own, so it is never translated again.
  const patchPerson = (id: string, name: string) => updatePeople(draft.people.map(person => person.id === id ? { id, name } : person));
  const selfParticipant = (): Participant => ({ id: newId(), name: t('Me'), autoName: true });
  const addItem = () => {
    const id = newId();
    updateItems([...draft.items, { id, name: '', quantity: 1, unitCents: 0, assignedTo: [] }]);
    queueMicrotask(() => focusField(`item-${id}`));
  };
  const addPerson = () => {
    const empty = draft.people.find(person => !person.name.trim());
    if (empty) { focusField(`person-${empty.id}`); return; }
    const id = newId();
    updatePeople([...draft.people, { id, name: '' }]);
    queueMicrotask(() => focusField(`person-${id}`));
  };
  const removePerson = (id: string) => { updatePeople(draft.people.filter(person => person.id !== id)); updateItems(draft.items.map(item => ({ ...item, assignedTo: item.assignedTo.filter(personId => personId !== id) }))); };
  const current = (item: BillItem) => draft.items.find(row => row.id === item.id) ?? item;
  const toggle = (item: BillItem, personId: string) => { const assigned = current(item).assignedTo; patchItem(item.id, { assignedTo: assigned.includes(personId) ? assigned.filter(id => id !== personId) : [...assigned, personId] }); };
  const toggleAll = (item: BillItem) => patchItem(item.id, { assignedTo: current(item).assignedTo.length === draft.people.length ? [] : draft.people.map(person => person.id) });
  const clear = () => {
    if (!confirm(t('Start a new bill? This will remove the current draft from this device.'))) return;
    setRows([]); setServicePercent(DEFAULT_SERVICE_PERCENT); setParticipants([selfParticipant()]); setScanNotice(false); setScanWarnings([]); setStage('bill');
    try { localStorage.removeItem(STORAGE_KEY); } catch { setStorageAvailable(false); }
  };
  const scan = async (file?: File) => {
    if (!file) return;
    setScanError(''); setScanWarnings([]);
    if (!navigator.onLine) { setScanError('You are offline. Connect to scan a receipt, or enter items manually.'); return; }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) { setScanError('Choose a receipt photo in JPG, PNG, or WebP format.'); return; }
    setScanBusy(true);
    try {
      const photo = await preparePhoto(file);
      if (photo.size > 4 * 1024 * 1024) throw new Error('This photo is too large after preparation. Try a smaller image.');
      const form = new FormData(); form.append('image', photo);
      const response = await fetch('/api/scan', { method: 'POST', body: form });
      const data = await response.json() as { items?: Array<{ name: string; quantity: number; unitCents: number }>; serviceCents?: number; warnings?: string[]; error?: string };
      if (!response.ok) throw new Error(data.error || 'Could not read this photo.');
      const valid = (data.items ?? []).filter(row => typeof row.name === 'string' && row.name.trim() && Number.isInteger(row.quantity) && row.quantity > 0 && Number.isInteger(row.unitCents) && row.unitCents >= 0);
      if (!valid.length) throw new Error('No items were found. Try a clearer photo or add them manually.');
      // The printed service sets the percentage. Receipts already on the bill
      // keep their service at the current percentage, so two receipts add up.
      const scannedService = Number.isSafeInteger(data.serviceCents) ? Number(data.serviceCents) : 0;
      const warnings = [...(data.warnings ?? [])];
      if (scannedService > 0) {
        const before = percentOf(subtotal(draft.items), draft.servicePercent);
        const after = subtotal(draft.items) + subtotal(valid);
        const next = Math.min(MAX_SERVICE_PERCENT, servicePercent(before + scannedService, after));
        if (percentOf(after, next) !== before + scannedService) warnings.push('The printed service charge is not a whole percentage of the items. Check the percentage.');
        setServicePercent(next);
      }
      updateItems([...draft.items, ...valid.map(row => ({ ...row, name: row.name.trim(), id: newId(), assignedTo: [] }))]);
      setScanNotice(true); setScanWarnings(warnings);
    } catch (error) { setScanError(error instanceof Error ? error.message : 'Could not read this photo.'); }
    finally { setScanBusy(false); }
  };
  const copy = async (detailed: boolean) => {
    if (!isComplete()) return;
    const text = detailed ? detailedText(items(), people(), totals(), t, percent()) : summaryText(people(), totals(), t, percent());
    try { await navigator.clipboard.writeText(text); setCopyStatus('Copied to clipboard.'); }
    catch { setCopyStatus('Copy is unavailable in this browser.'); }
  };

  const photoInput = (label: string, capture?: 'environment') => <label class={["dock-button", { busy: scanBusy() }]}><CameraIcon gallery={!capture} /><span>{t(label === 'Take photo' ? 'Photo' : 'Gallery')}</span><input class="sr-only" type="file" accept="image/jpeg,image/png,image/webp" capture={capture} aria-label={t(label)} disabled={scanBusy()} onChange={e => { void scan(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} /></label>;

  return <Theme class="app-shell" accent="green" shape="square">
    <a class="skip-link" href="#main">{t('Skip to content')}</a>
    <header class="topbar"><a href="https://www.plu.nz/" class="brand" aria-label={t('PLUNZ home')}><svg class="brand-mark" viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#0f0f0f"/><path d="M32 6 21 23h8v9h6v-9h8Z" fill="#FAB387"/><path d="m32 58 11-17h-8v-9h-6v9h-8Z" fill="#89b4fa"/><path d="M6 32 23 21v8h9v6h-9v8Z" fill="#a6e3a1"/><path d="m58 32-17 11v-8h-9v-6h9v-8Z" fill="#f38ba8"/></svg><span>PLUNZ<span class="brand-dot">.</span></span></a><span class="product-tag">SPLIT / 01</span>
      <div class="header-actions"><label class="icon-button language-button" title={t('Language')}><GlobeIcon /><select aria-label={t('Language')} value={preference()} onChange={event => changeLanguage(event.currentTarget.value as Preference)}><option value="system">{t('System language')}</option><option value="en">English</option><option value="pt">Português</option><option value="es">Español</option></select></label><button type="button" class="icon-button text-icon-button" onClick={clear}><NewBillIcon /><span>{t('New bill')}</span></button></div></header>
    <div class="bill-summary" role="status" aria-live="off"><span>{t('Bill total')}</span><strong>{formatMoney(totals().totalCents)}</strong><span class="bill-meta"><span class="bill-counts">{items().length} {t(items().length === 1 ? 'item' : 'items')} · {people().length} {t(people().length === 1 ? 'person' : 'people')}</span><Show when={service() > 0}><span class="bill-service">{t('incl. service')} {formatMoney(service())}</span></Show></span></div>
    <main id="main" class="main-content">
      <Show when={stage() === 'bill'}><section class="workspace" aria-labelledby="bill-heading">
        <div class="section-head"><div><p class="section-kicker">{t('STEP 01 / YOUR BILL')}</p><h2 id="bill-heading">{t('What’s on the bill?')}</h2></div></div>
        <Show when={scanError()}><p role="alert" class="alert">{t(scanError())}</p></Show>
        <div class="list-header"><h3>{t('Items')} <span>{items().length}</span></h3><span>{t('QUANTITY × UNIT PRICE')}</span></div>
        <div class="service-row"><label for="service-percent"><span>{t('Service charge')}</span><small><b>{formatMoney(service())}</b> · {t('By what each person had')}</small></label><QuantityControl id="service-percent" value={percent()} min={0} max={MAX_SERVICE_PERCENT} suffix="%" onChange={updateServicePercent} increaseLabel={t('Increase service charge')} decreaseLabel={t('Decrease service charge')} /></div>
        <Show when={items().length === 0}><p class="subtle">{t('Scan a receipt or add items one by one with the buttons below.')}</p></Show>
        <Show when={scanNotice()}><p class="subtle">{t('Check names, quantities, and prices against your receipt. AI can make mistakes.')}</p></Show><For each={scanWarnings()}>{warning => <p class="warning">{t(warning)}</p>}</For>
        <For each={items()} keyed={item => item.id}>{(item, index) => <div class="item-card candidate-card"><div class="candidate-heading"><label class="candidate-name"><span class="sr-only">{t('Name')}</span><input id={`item-${item().id}`} class="text-input" type="text" maxlength="120" placeholder={t('e.g. Pizza')} value={item().name} onInput={e => patchItem(item().id, { name: e.currentTarget.value })} /></label></div><div class="item-fields candidate-fields"><div class="quantity-field"><label for={`item-qty-${item().id}`}>{t('Qty')}</label><QuantityControl id={`item-qty-${item().id}`} value={item().quantity} onChange={quantity => patchItem(item().id, { quantity })} increaseLabel={t('Increase quantity')} decreaseLabel={t('Decrease quantity')} /></div><label>{t('Unit price')}<input class="text-input" type="text" inputmode="numeric" value={moneyInput(item().unitCents)} onInput={e => { const cents = moneyFromDigits(e.currentTarget.value); if (cents !== null) { e.currentTarget.value = moneyInput(cents); patchItem(item().id, { unitCents: cents }); } else e.currentTarget.value = moneyInput(item().unitCents); }} /></label><button class="remove-icon" type="button" aria-label={`${t('Remove')} ${item().name || `${t('ITEM')} ${index() + 1}`}`} onClick={() => updateItems(draft.items.filter(row => row.id !== item().id))}><TrashIcon /></button></div></div>}</For>
      </section></Show>

      <Show when={stage() === 'people'}><section class="workspace people-workspace" aria-labelledby="people-heading"><div class="section-head"><div><p class="section-kicker">{t('STEP 02 / THE TABLE')}</p><h2 id="people-heading">{t('Who’s sharing?')}</h2></div></div><p class="subtle">{t('Add each person who owes part of the bill. Names stay on this device.')}</p><div class="people-list"><For each={people()} keyed={person => person.id}>{(person, index) => <div class="person-row"><span class="person-number">{String(index()+1).padStart(2,'0')}</span><label class="sr-only" for={`person-${person().id}`}>{t('Person')} {index()+1} {t('Name')}</label><input id={`person-${person().id}`} class="text-input" type="text" maxlength="60" placeholder={`${t('Person')} ${index()+1}`} value={person().name} enterkeyhint="next" onInput={e => patchPerson(person().id, e.currentTarget.value)} onBlur={() => { if (!draft.people.find(row => row.id === person().id)?.name.trim()) removePerson(person().id); }} onKeyDown={e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); addPerson(); } }} /><button class="remove-icon" type="button" aria-label={`${t('Remove')} ${person().name || `${t('Person')} ${index()+1}`}`} onClick={() => removePerson(person().id)}><TrashIcon /></button></div>}</For></div></section></Show>

      <Show when={stage() === 'split'}><section class="workspace" aria-labelledby="split-heading"><div class="section-head"><div><p class="section-kicker">{t('STEP 03 / THE SPLIT')}</p><h2 id="split-heading">{t('Who had what?')}</h2></div></div><p class="subtle">{t('Choose everyone who shared each item. Use “Everyone” for a common item.')}</p><For each={items()}>{(item, index) => <div class="assignment-card"><div class="assignment-head"><div><span class="item-index">{t('ITEM')} {String(index()+1).padStart(2,'0')}</span><h3>{item.name || `${t('ITEM')} ${index()+1}`}</h3><p>{item.quantity} × {formatMoney(item.unitCents)} <b>{formatMoney(item.quantity * item.unitCents)}</b></p></div><button type="button" class="everyone-button" aria-pressed={item.assignedTo.length === people().length ? "true" : "false"} onClick={() => toggleAll(item)}>{t('Everyone')}</button></div><div class="person-chips"><For each={people()}>{person => <button type="button" class={["person-chip", { selected: item.assignedTo.includes(person.id) }]} aria-pressed={item.assignedTo.includes(person.id) ? "true" : "false"} onClick={() => toggle(item, person.id)}><span aria-hidden="true">{item.assignedTo.includes(person.id) ? '✓' : '+'}</span>{person.name.trim() || t('Unnamed')}</button>}</For></div></div>}</For><div class="result-panel"><div class="result-title"><span>{t('THE RESULT')}</span></div><For each={people()}>{person => <div class="result-person"><span>{person.name.trim() || t('Unnamed')}<Show when={totals().serviceCents > 0}><small class="result-breakdown">{formatMoney(totals().consumption[person.id] ?? 0)} + {formatMoney(totals().service[person.id] ?? 0)} {t('service')}</small></Show></span><strong>{formatMoney(totals().totals[person.id] ?? 0)}</strong></div>}</For><div class="result-total"><Show when={isComplete()} fallback={<span>{t('Bill total')}</span>}><p class="reconciled">✓ {t('Every cent is accounted for.')}</p></Show><strong>{formatMoney(totals().totalCents)}</strong></div></div></section></Show>
      <Show when={!storageAvailable()}><div class="footer-note"><p role="status">{t('This browser could not save your draft. Keep this page open until you finish.')}</p></div></Show>

    </main>
    <div class={["bottom-dock", { typing: typing() }]} ref={el => (dock = el)}>
      <div class="action-bar" role="region" aria-label={t('Actions')}>
        <Show when={stage() === 'bill'}>
          <Show when={scanBusy()}><div class="dock-note scan-loading" role="status" aria-live="polite"><span class="scan-spinner" aria-hidden="true"/><span>{t('Reading receipt…')}</span></div></Show>
          <div class="dock-row three">{photoInput('Choose from gallery')}{photoInput('Take photo', 'environment')}<button type="button" class="dock-button primary" aria-label={t('Add an item')} onClick={addItem}><span aria-hidden="true">+</span><span>{t('Item')}</span></button></div>
        </Show>
        <Show when={stage() === 'people'}><div class="dock-row"><button type="button" class="dock-button primary" onClick={addPerson}><span aria-hidden="true">+</span><span>{t('Add a person')}</span></button></div></Show>
        <Show when={stage() === 'split'}>
          <p class={["dock-note", { incomplete: !isComplete() }]} role="status">{isComplete() ? t(copyStatus()) : `${totals().unassigned.length} ${totals().unassigned.length === 1 ? t('item still needs') : t('items still need')} ${t('a person. Assign every item to finish the split.')}`}</p>
          <div class="dock-row two"><button type="button" class="dock-button" disabled={!isComplete()} onClick={() => void copy(true)}><ListIcon /><span>{t('Copy details')}</span></button><button type="button" class="dock-button primary" disabled={!isComplete()} onClick={() => void copy(false)}><CopyIcon /><span>{t('Copy summary')}</span></button></div>
        </Show>
      </div>
      <nav class="bottom-nav" aria-label={t('Bill steps')}><button type="button" class={{ active: stage() === 'bill' }} aria-current={stage() === 'bill' ? 'step' : undefined} onClick={() => setStage('bill')}><span>01</span> {t('Bill')}</button><button type="button" class={{ active: stage() === 'people' }} aria-current={stage() === 'people' ? 'step' : undefined} onClick={() => setStage('people')}><span>02</span> {t('People')}</button><button type="button" class={{ active: stage() === 'split' }} aria-current={stage() === 'split' ? 'step' : undefined} onClick={() => setStage('split')}><span>03</span> {t('Split')}</button></nav>
    </div>
  </Theme>;
}

function ListIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/></svg>;
}

function CopyIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11"/><path d="M5 15H4V4h11v1"/></svg>;
}

function GlobeIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.7 5.6 3.7 9s-1.2 6.4-3.7 9c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3Z"/></svg>;
}

function NewBillIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H6v18h12V7Z"/><path d="M14 3v4h4M12 11v6M9 14h6"/></svg>;
}

function CameraIcon(props: { gallery?: boolean }) {
  return props.gallery
    ? <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/></svg>
    : <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8h4l2-3h6l2 3h4v12H3Z"/><circle cx="12" cy="13" r="4"/></svg>;
}

function TrashIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>;
}

function QuantityControl(props: { id: string; value: number; onChange: (value: number) => void; increaseLabel: string; decreaseLabel: string; min?: number; max?: number; suffix?: string }) {
  const min = () => props.min ?? 1;
  const max = () => props.max ?? 999;
  const clamp = (value: number) => Math.max(min(), Math.min(max(), Number.isFinite(value) ? Math.trunc(value) : min()));
  return <div class={["quantity-control", { "has-suffix": !!props.suffix }]}>
    <button type="button" aria-label={props.decreaseLabel} disabled={props.value <= min()} onClick={() => props.onChange(clamp(props.value - 1))}>−</button>
    <span class="quantity-value"><input id={props.id} class="text-input" type="number" inputmode="numeric" min={min()} max={max()} step="1" value={props.value} onChange={event => { const value = clamp(Number(event.currentTarget.value)); event.currentTarget.value = String(value); props.onChange(value); }} /><Show when={props.suffix}><span class="quantity-suffix" aria-hidden="true">{props.suffix}</span></Show></span>
    <button type="button" aria-label={props.increaseLabel} disabled={props.value >= max()} onClick={() => props.onChange(clamp(props.value + 1))}>+</button>
  </div>;
}

function isBillItem(value: unknown): value is BillItem {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  return typeof row.id === 'string' && typeof row.name === 'string' && Number.isInteger(row.quantity) && Number(row.quantity) > 0 && Number.isInteger(row.unitCents) && Number(row.unitCents) >= 0 && Array.isArray(row.assignedTo) && row.assignedTo.every(id => typeof id === 'string');
}
function isParticipant(value: unknown): value is Participant {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  return typeof row.id === 'string' && typeof row.name === 'string';
}
