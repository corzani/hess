<script lang="ts">
  import { num, t, tx, type Key } from '../../shared/i18n';
  import WinButtons from './WinButtons.svelte';
  import { dragBar } from '../lib/winbar';
  import type { ManagerState } from '../../shared/types';
  import { s } from '../lib/session.svelte';
  import { defined } from '../../shared/fp';
  type Entry = ManagerState['entries'][number];
  type Opt = NonNullable<Entry['options']>[number];
  const titleBar = window.engineBridge?.bar;

  let dlg: HTMLDialogElement;
  let sel = $state('');
  let sure = $state('');
  let chosen = $state<Record<string, string>>({});
  $effect(() => { if (s.managing && !dlg.open) dlg.showModal(); else if (!s.managing && dlg.open) dlg.close(); });

  $effect(() => { if (s.managing && s.managerAt) { sel = s.managerAt; s.managerAt = ''; } });

  const m = $derived(s.manager);
  const task = (id: string) => m?.tasks.find(x => x.id === id);
  /** a job with this id is running (a failed one does not hold anything back) */
  const busy = (id: string) => task(id)?.state === 'running';

  // List on the left: catalogue of the current game (with the nets under Leela), engines from disk, common settings.
  const game = $derived(s.tree.game);
  const STATE = { ok: 'INSTALLED', update: 'UPDATE_AVAILABLE', bad: 'FILE_MISSING', busy: 'IN_PROGRESS' } as const satisfies Record<string, Key>;
  type Item = { id: string; name: string; sub: boolean; state: keyof typeof STATE | '' };
  const item = (id: string, name: string, sub: boolean, state: Item['state']): Item => ({ id, name, sub, state });
  const items = $derived<Item[]>(!m ? [] : [
    ...m.engines.filter(e => e.game === game).flatMap(e => [
      item(e.id, e.name, false, task(e.id) ? 'busy' : e.installed ? (e.installed.ok ? (e.installed.managed && e.installed.vs === 'older' ? 'update' : 'ok') : 'bad') : ''),
      ...(e.nets ? m.entries.filter(x => x.parent === e.id).map(x => item(x.id, x.name, true, x.ok ? 'ok' : 'bad')) : []),
    ]),
    ...m.entries.filter(x => x.custom && x.game === game).map(x => item(x.id, x.name, false, x.ok ? 'ok' : 'bad')),
  ]);

  // Tablebases are only for chess.
  const tbHere = $derived(game === 'chess' && !!m);
  const cur = $derived(sel === 'general' || (sel === 'tablebase' && tbHere) || items.some(i => i.id === sel) ? sel : items[0]?.id ?? '');
  const eng = $derived(m?.engines.find(e => e.id === cur));
  const entry = $derived(m?.entries.find(e => e.id === cur));
  const build = $derived(eng && (eng.builds.find(b => b.id === (chosen[eng.id] ?? eng.installed?.build)) ?? eng.builds[0]));
  const needsInstall = $derived(!!eng && !!build && (!eng.installed?.ok || !eng.installed.managed || eng.installed.vs !== 'tested' || build.id !== (eng.installed.build ?? build.id)));

  $effect(() => { if (s.managing && entry?.ok && !entry.options) s.mgr({ t: 'mgr-options', id: entry.id }); });

  const size = (mb?: number) => mb === undefined ? '' : mb >= 1000 ? `${num(mb / 1000, mb < 10_000 ? 1 : 0)} GB` : mb < 10 ? `${num(mb, 1)} MB` : `${Math.round(mb)} MB`;
  const HASH = [64, 128, 256, 512, 1024, 2048, 4096, 8192];
  const hashes = (v: number | null) => [...new Set([...HASH, ...(v ? [v] : [])])].sort((a, b) => a - b);

  const KNOWN: Record<string, [Key, Key?]> = {
    UCI_LimitStrength: ['LIMIT_STRENGTH', 'MAKES_IT_PLAY_AT_ELO'],
    UCI_Elo: ['ELO_LEVEL', 'COUNTS_ONLY_IF_STRENGTH_IS'],
    'Skill Level': ['SKILL', 'LOWER_MORE_MISTAKES'],
    SyzygyPath: ['SYZYGY_TABLEBASE_FOLDER', 'ENDGAMES_PLAYED_PERFECTLY_IF_YOU'],
    Contempt: ['CONTEMPT_FOR_DRAW'],
  };
  const groups = $derived.by(() => {
    const o = entry?.options ?? [];
    return { main: Object.keys(KNOWN).flatMap(k => o.filter(x => x.name === k)), rest: o.filter(x => !(x.name in KNOWN)) };
  });
  const changed = $derived(!!entry && (entry.threads !== null || entry.hash !== null || !!entry.options?.some(o => o.value !== o.def)));

  function pick(id: string) { sel = id; sure = ''; }
  function remove(id: string) {
    if (sure !== id) { sure = id; return; }
    sure = '';
    if (id.startsWith('tb-')) s.mgr({ t: 'mgr-tb-remove', id: id.slice(3) as '345' | '6' });
    else s.mgr({ t: 'mgr-remove', id });
  }
  function setOpt(id: string, name: string, el: HTMLInputElement | HTMLSelectElement) {
    const value = el instanceof HTMLInputElement && el.type === 'checkbox' ? String(el.checked) : el.value;
    s.mgr({ t: 'mgr-config', id, option: { name, value: value === '' && el.type === 'number' ? null : value } });
  }
</script>

{#snippet progress(id: string)}
  {@const job = task(id)}
  {#if job?.state === 'failed'}
    <p class="err" role="alert">{t('FAILED')} {job.error} <button class="bare" onclick={() => s.mgr({ t: 'mgr-cancel', id })}>{t('CLOSE')}</button></p>
  {:else if job}
    {@const counting = job.phase.startsWith('DOWNLOADING') && job.total > 0}
    <div class="prog">
      <progress value={counting ? job.done / job.total : undefined}></progress>
      <span class="num">{t(job.phase)}{counting ? ` ${t('DONE_OF_TOTAL', { done: size(job.done / 1e6), total: size(job.total / 1e6) })}` : '…'}</span>
      <button onclick={() => s.mgr({ t: 'mgr-cancel', id })}>{t('CANCEL')}</button>
    </div>
  {/if}
{/snippet}

{#snippet del(id: string, what: string)}
  <button class:danger={sure === id} onclick={() => remove(id)} onblur={() => (sure = '')}>{sure === id ? what : t('REMOVE')}</button>
{/snippet}

{#snippet option(e: Entry, o: Opt)}
  {@const [label, hint] = KNOWN[o.name] ?? [o.name]}
  <div class="row">
    <label for="o-{o.name}">{tx(label)}{#if hint}<small>{t(hint)}</small>{/if}</label>
    {#if o.type === 'check'}<input id="o-{o.name}" type="checkbox" checked={o.value === 'true'} onchange={ev => setOpt(e.id, o.name, ev.currentTarget)}>
    {:else if o.type === 'spin'}<input id="o-{o.name}" type="number" min={o.min} max={o.max} value={o.value} title={o.min !== undefined ? t('FROM_MIN_TO_MAX', { min: o.min, max: o.max ?? '' }) : ''} onchange={ev => setOpt(e.id, o.name, ev.currentTarget)}>
    {:else if o.type === 'combo'}<select id="o-{o.name}" value={o.value} onchange={ev => setOpt(e.id, o.name, ev.currentTarget)}>{#each o.vars ?? [] as v (v)}<option value={v}>{v}</option>{/each}</select>
    {:else}<input id="o-{o.name}" type="text" class="wide" value={o.value} placeholder={t('NOT_SET')} onchange={ev => setOpt(e.id, o.name, ev.currentTarget)}>{/if}
  </div>
{/snippet}

{#snippet settings(e: Entry)}
  <section>
    <div class="head"><h3>{t('SETTINGS')}</h3>{#if changed}<button class="bare link" onclick={() => s.mgr({ t: 'mgr-reset', id: e.id })}>{t('RESTORE_DEFAULTS')}</button>{/if}</div>
    {#if e.fixedNodes}
      <p class="muted">{t('IT_PLAYS_ON_INSTINCT_WITHOUT')}</p>
    {:else}
      <div class="row"><label for="thr">{t('THREADS')}<small>{t('AUTOMATIC_SHARES_COMMON_ONES_AMONG')}</small></label>
        <select id="thr" value={String(e.threads ?? '')} onchange={ev => s.mgr({ t: 'mgr-config', id: e.id, threads: ev.currentTarget.value ? Number(ev.currentTarget.value) : null })}>
          <option value="">{t('AUTOMATIC')}</option>{#each { length: m!.cores } as _, i (i)}<option value={String(i + 1)}>{i + 1}</option>{/each}</select></div>
      {#if !e.parent}
        <div class="row"><label for="hsh">{t('HASH')}</label>
          <select id="hsh" value={String(e.hash ?? '')} onchange={ev => s.mgr({ t: 'mgr-config', id: e.id, hash: ev.currentTarget.value ? Number(ev.currentTarget.value) : null })}>
            <option value="">{t('COMMON_N_MB', { n: m!.hash })}</option>{#each hashes(e.hash) as h (h)}<option value={String(h)}>{h} MB</option>{/each}</select></div>
      {/if}
    {/if}
    {#if e.optionsError}<p class="err">{t('CANNOT_READ_OPTIONS_ERROR', { error: e.optionsError })}</p>
    {:else if !e.options}{#if e.ok}<p class="muted">{t('READING_ENGINE_OPTIONS')}</p>{/if}
    {:else}
      {#each groups.main as o (o.name)}{@render option(e, o)}{/each}
      {#if groups.rest.length}
        <details><summary>{t('ADVANCED_OPTIONS_N', { n: groups.rest.length })}</summary>
          <p class="small muted">{t('WITH_ENGINES_OWN_NAMES')}</p>
          {#each groups.rest as o (o.name)}{@render option(e, o)}{/each}</details>
      {/if}
    {/if}
  </section>
{/snippet}

<dialog bind:this={dlg} class:titled={titleBar} onclose={() => s.closeManager()} aria-labelledby="mgr-title">
  <header>
    <h1 id="mgr-title">{t('ENGINES')}</h1>
    {#if m?.checking}<span class="muted">{t('LOOKING_FOR_LATEST_VERSIONS')}</span>{/if}
    <button class="close" onclick={() => dlg.close()}>{t('CLOSE')}</button>
  </header>
  {#if m}
    {#if m.offline}<p class="small muted bar">{t('I_DO_NOT_KNOW_WHETHER', { why: m.offline })}</p>{/if}
    <div class="cols">
      <nav aria-label={t('ENGINES')}>
        {#each items as i (i.id)}
          <button class="item" class:sub={i.sub} aria-current={cur === i.id} onclick={() => pick(i.id)}>
            <span>{i.name}</span>{#if i.state && !i.sub}<small class={i.state}>{t(STATE[i.state])}</small>{/if}</button>
        {/each}
        <div class="foot">
          {#if m.canPick}<button class="item" disabled={busy('custom')} onclick={() => s.pickEngine()}>{t('ADD_FROM_FILE')}</button>{/if}
          {@render progress('custom')}
          {#if tbHere}<button class="item" aria-current={cur === 'tablebase'} onclick={() => pick('tablebase')}>
            <span>Tablebase</span>{#if busy('tablebase')}<small class="busy">{t(STATE.busy)}</small>{:else if m.tablebase.men}<small class="ok">{t('UP_TO_N_PIECES', { n: m.tablebase.men })}</small>{/if}</button>{/if}
          <button class="item" aria-current={cur === 'general'} onclick={() => pick('general')}>{t('COMMON_SETTINGS')}</button>
        </div>
      </nav>

      <div class="detail">
        {#key cur}
        {#if cur === 'general'}
          <h2>{t('COMMON_SETTINGS')}</h2>
          <p class="muted">{t('THEY_APPLY_TO_EVERY_ENGINE')}</p>
          <section>
            <div class="row"><label for="g-thr">{t('THREADS_IN_TOTAL')}<small>{t('SHARED_AMONG_RUNNING_ENGINES_THIS', { n: m.cores })}</small></label>
              <input id="g-thr" type="number" min="1" max={m.cores} value={m.threads} onchange={e => s.mgr({ t: 'mgr-settings', threads: Number(e.currentTarget.value), hash: m.hash })}></div>
            <div class="row"><label for="g-hsh">{t('HASH_PER_ENGINE')}</label>
              <select id="g-hsh" value={String(m.hash)} onchange={e => s.mgr({ t: 'mgr-settings', threads: m.threads, hash: Number(e.currentTarget.value) })}>
                {#each hashes(m.hash) as h (h)}<option value={String(h)}>{h} MB</option>{/each}</select></div>
          </section>
          <p class="small muted path">{t('DOWNLOADED_FILES_ARE_IN_DIR', { dir: m.dir })}</p>
          {#if m.cage}
            {@const c = m.cage}
            <h3>{t('CAGE')}</h3>
            <p class="small cage" class:muted={c.files && c.network}>{t(c.files && c.network ? 'CAGE_FULL' : c.files ? 'CAGE_FILES_ONLY' : c.network ? 'CAGE_NETWORK_ONLY' : 'CAGE_NONE')}</p>
          {/if}
        {:else if cur === 'tablebase'}
          {@const tbBusy = busy('tablebase')}
          <h2>Tablebase</h2>
          <p>{t('ENDGAMES_WITH_FEW_PIECES_FULLY')}</p>
          <p class="small muted">{t('SYZYGY_TABLEBASES_BY_RONALD_DE')} · <a href="https://tablebase.lichess.ovh/tables/standard/" target="_blank" rel="noreferrer">{t('WEBSITE')}</a></p>
          {@render progress('tablebase')}
          {#each m.tablebase.sets as x (x.id)}
            {@const need = m.tablebase.sets.find(y => y.men < x.men && !y.installed)}
            <div class="row net"><div><strong>{x.name}</strong><small>{x.about} · {t('N_FILES', { n: x.files })}, {size(x.bytes / 1e6)}</small>
              {#if x.installed}<small class="ok">{t('INSTALLED')}</small>{:else if x.partial}<small>{t('INTERRUPTED_K_FILES_OF_N', { k: x.partial, n: x.files })}</small>{/if}</div>
              {#if !tbBusy}
                {#if !x.installed}<button class:primary={!m.tablebase.men && !need} onclick={() => s.mgr({ t: 'mgr-tb', id: x.id })}>{t(x.partial ? 'RESUME' : 'INSTALL')}{need ? ` ${t('WITH_NAME', { name: need.name.toLowerCase() })}` : ''}</button>{/if}
                {#if x.installed || x.partial}{@render del(`tb-${x.id}`, x.men === Math.min(...m.tablebase.sets.map(y => y.men)) ? t('REMOVE_ALL_TABLEBASES') : t('CONFIRM_REMOVE'))}{/if}
              {/if}</div>
          {/each}
          <p class="small muted path">{t('THEY_ARE_IN_DIR', { dir: m.tablebase.dir })}</p>
        {:else if eng}
          <h2>{eng.name}</h2>
          <p>{eng.about}</p>
          <p class="small muted">{eng.installed?.version ? `${t('VERSION_V', { v: eng.installed.version })} · ` : ''}{eng.license} · <a href={eng.home} target="_blank" rel="noreferrer">{t('PROJECT_PAGE')}</a></p>
          {#if eng.blocked && !eng.installed}<p class="note">{eng.blocked}</p>{/if}
          {#if eng.installed && !eng.installed.ok}<p class="err">{t('ENGINE_FILE_IS_GONE_DOWNLOAD')}</p>{/if}

          {#if eng.installed?.vs === 'newer'}<p class="note">{t('YOU_ARE_USING_V_NOT', { v: eng.installed.version ?? '', tested: build?.version ?? '' })}</p>{/if}
          {#if eng.installed?.noEval}<p class="note">{t('WITH_THIS_VERSION_PIECE_VALUES')}</p>{/if}
          {#if eng.builds.length > 1}
            <div class="row"><label for="bld">{t('VERSION_FOR')}</label>
              <select id="bld" value={build?.id} disabled={busy(eng.id)} onchange={ev => (chosen = { ...chosen, [eng.id]: ev.currentTarget.value })}>
                {#each eng.builds as x (x.id)}<option value={x.id}>{x.label}</option>{/each}</select></div>
          {/if}
          {@render progress(eng.id)}
          {#if !busy(eng.id)}
            <div class="act">
              {#if needsInstall && build}
                <button class:primary={!eng.installed?.ok || eng.installed.vs === 'older'} disabled={!build.version} onclick={() => s.mgr({ t: 'mgr-install', id: eng.id, build: build.id })}>
                  {t(!eng.installed?.ok ? 'INSTALL_V' : !eng.installed.managed ? 'DOWNLOAD_V_INTO_APP' : eng.installed.vs === 'newer' ? 'BACK_TO_V' : eng.installed.vs === 'older' ? 'UPDATE_TO_V' : 'INSTALL_V', { v: build.version ?? '' })}{build.mb ? ` (${size(build.mb)})` : ''}</button>
              {/if}
              {#if eng.nets && !eng.builds.length && m.canPick}<button class:primary={!eng.installed} onclick={() => s.pickEngine()}>{t(eng.installed ? 'CHANGE_FILE' : 'CHOOSE_LC0_FILE')}</button>{/if}
              {#if build?.newer && build.newer !== eng.installed?.version}
                <button onclick={() => s.mgr({ t: 'mgr-install', id: eng.id, build: build.id, newer: true })} title={t('NOT_YET_TESTED_WITH_THIS')}>{t('TRY_V', { v: build.newer })}{build.newerMb ? ` (${size(build.newerMb)})` : ''}</button>
              {/if}
              {#if eng.installed}{@render del(eng.id, eng.nets ? t('REMOVE_LEELA_AND_ITS_NETS') : t('CONFIRM_REMOVE'))}{/if}
            </div>
          {/if}

          {#if build?.newer && build.newer !== eng.installed?.version}<p class="small muted">{t('V_IS_OUT_NOT_YET', { v: build.newer, tested: build.version ?? '' })}</p>{/if}

          {#if eng.nets}
            {@const ready = !!eng.installed?.ok || eng.builds.length > 0}
            {#each ([['strong', 'NETS', 'LEELA_NEEDS_AT_LEAST_ONE'], ['human', 'MAIA_NETS', 'THEY_PLAY_LIKE_PERSON_OF']] as const) as [g, title, hint] (g)}
              <section><h3>{t(title)}</h3><p class="small muted">{t(hint)}</p>
                {#if g === 'human'}
                  {@const todo = m.nets.filter(n => n.group === g && !n.installed && !busy(n.id))}
                  <p class="small muted">{t('WITH_ONE_OR_MORE_OF')}</p>
                  {#if todo.length > 1}<div class="act"><button disabled={!ready} title={ready ? '' : t('LEELA_LC0_IS_NEEDED_FIRST')} onclick={() => { for (const n of todo) s.mgr({ t: 'mgr-net', id: n.id, ...defined({ build: build?.id }) }); }}>{t('INSTALL_THEM_ALL_SIZE', { size: size(todo.reduce((a, n) => a + n.mb, 0)) })}</button></div>{/if}
                {/if}
                {#each m.nets.filter(n => n.group === g) as n (n.id)}
                  <div class="row net"><div><strong>{n.name}</strong>{#if n.recommended}<span class="tag">{t('RECOMMENDED')}</span>{/if}<small>{n.about} · {size(n.mb)}</small>{@render progress(n.id)}</div>
                    {#if n.installed}<button onclick={() => pick(`net-${n.id}`)}>{t('OPEN')}</button>
                    {:else if !busy(n.id)}<button disabled={!ready} title={ready ? '' : t('LEELA_LC0_IS_NEEDED_FIRST')} onclick={() => s.mgr({ t: 'mgr-net', id: n.id, ...defined({ build: build?.id }) })}>{t('INSTALL')}</button>{/if}</div>
                {/each}</section>
            {/each}
          {:else if entry}{@render settings(entry)}{/if}
        {:else if entry}
          <h2>{entry.name}</h2>
          {#if entry.parent}<p>{m.nets.find(n => n.id === entry.net)?.about}. {t('IT_USES_LEELA_PROGRAM')}</p>{:else}<p class="small muted path">{entry.path}</p>{/if}
          {#if !entry.ok}<p class="err">{t('FILE_IS_GONE')}</p>{/if}
          <div class="act">{@render del(entry.id, t('CONFIRM_REMOVE'))}</div>
          {@render settings(entry)}
        {:else if game === 'draughts'}
          <h2>Scan</h2>
          <p>{t('STRONGEST_FREE_ENGINE_FOR_INTERNATIONAL')}</p>
          <p class="note">{t('IT_IS_NOT_RELEASED_COMPILED')} <code>scripts/scan-linux.sh</code> {t('BUILDS_IT_PODMAN_NEEDED_THEN')} <code>scan</code>{t('NEXT_TO_IT_MUST_STAY')} <code>scan.ini</code> {t('AND_FOLDER')} <code>data</code>.</p>
          <p class="small muted"><a href="https://github.com/RoepStoep/scan" target="_blank" rel="noreferrer">{t('SCAN_SOURCES')}</a></p>
        {/if}
        {/key}
      </div>
    </div>
  {:else}<p class="bar muted">{t('LOADING')}</p>{/if}
  <!-- With the manager open the rest of the page is blocked: the window must still be movable and closable. -->
  {#if titleBar}<div class="strip" use:dragBar={titleBar}><WinButtons /></div>{/if}
</dialog>

<style>
  dialog { width: min(900px, calc(100vw - 32px)); height: min(700px, calc(100vh - 32px)); padding: 0; border: 1px solid var(--line); border-radius: 10px; background: var(--surface); color: var(--ink); overflow: hidden; }
  dialog.titled { height: min(700px, calc(100vh - 2 * var(--tb) - 12px)); } .strip { position: fixed; inset: 0 0 auto; height: var(--tb); display: flex; justify-content: flex-end; } .strip :global(button) { color: #fff; }
  dialog[open] { display: flex; flex-direction: column; } dialog::backdrop { background: rgb(0 0 0 / .5); }
  header { display: flex; align-items: center; gap: 12px; padding: 10px 16px; border-bottom: 1px solid var(--line); } h1 { font-size: 18px; margin: 0; } .close { margin-left: auto; }
  .bar { margin: 0; max-width: none; padding: 8px 16px; border-bottom: 1px solid var(--line); }
  .cols { flex: 1; min-height: 0; display: grid; grid-template-columns: 250px 1fr; }
  nav { background: var(--sunken); border-right: 1px solid var(--line); padding: 8px; overflow-y: auto; display: flex; flex-direction: column; gap: 2px; }
  .item { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; width: 100%; border: 0; background: none; text-align: left; padding: 7px 10px; }
  .item:hover:not(:disabled) { background: var(--accent-wash); } .item[aria-current="true"] { background: var(--accent); color: var(--accent-ink); font-weight: 600; } .item[aria-current="true"] small { color: inherit; }
  .item small { font-size: 12px; font-weight: 400; color: var(--ink2); white-space: nowrap; } .item small.bad { color: var(--bad); } .net small.ok { color: var(--good); } .item small.update { color: var(--warn); } .sub { padding-left: 26px; }
  .foot { margin-top: auto; padding-top: 8px; border-top: 1px solid var(--line); }
  .detail { overflow-y: auto; padding: 18px 22px 24px; } h2 { font-size: 22px; margin: 0 0 4px; } h3 { font-size: 15px; margin: 0; } p { margin: 4px 0; max-width: 62ch; }
  .small { font-size: 12px; } a { color: inherit; } .path { overflow-wrap: anywhere; } .err { color: var(--bad); } .note { background: var(--sunken); border-radius: 6px; padding: 9px 11px; margin: 10px 0; }
  .act { display: flex; gap: 8px; flex-wrap: wrap; margin: 14px 0 4px; } section { margin-top: 22px; } .head { display: flex; align-items: baseline; justify-content: space-between; } .link { text-decoration: underline; color: var(--ink2); }
  .row { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 8px 0; border-bottom: 1px solid var(--line); min-height: 48px; } .row label, .net > div { flex: 1; min-width: 0; overflow-wrap: anywhere; } small { display: block; font-size: 12px; color: var(--ink2); }
  input[type="number"], input[type="text"] { font: inherit; width: 110px; padding: 5px 8px; color: inherit; background: var(--surface); border: 1px solid var(--line); border-radius: 6px; } input.wide { width: 240px; } input[type="checkbox"] { width: 18px; height: 18px; accent-color: var(--accent); }
  .tag { margin-left: 8px; font-size: 12px; padding: 1px 7px; border-radius: 9px; background: var(--accent-wash); }
  summary { cursor: pointer; padding: 10px 0; font-weight: 600; } .prog { display: flex; gap: 10px; align-items: center; font-size: 12px; margin: 8px 0; flex-wrap: wrap; } progress { flex: 1; min-width: 90px; accent-color: var(--accent); }
  .danger { color: var(--bad); border-color: var(--bad); }
  @media (max-width: 640px) { .cols { grid-template-columns: 170px 1fr; } .detail { padding: 14px; } .item small { display: none; } }
</style>
