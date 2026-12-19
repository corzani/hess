<script lang="ts">
  import WinButtons from './WinButtons.svelte';
  import { dragBar } from '../lib/winbar';
  import type { ManagerState } from '../../shared/types';
  import { s } from '../lib/session.svelte';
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
  const task = (id: string) => m?.tasks.find(t => t.id === id);

  // Elenco a sinistra: catalogo del gioco in uso (con le reti sotto Leela), motori dal disco, impostazioni comuni.
  const game = $derived(s.tree.game);
  const items = $derived(!m ? [] : [
    ...m.engines.filter(e => e.game === game).flatMap(e => [
      { id: e.id, name: e.name, sub: false, state: task(e.id) ? 'busy' : e.installed ? (e.installed.ok ? (e.installed.managed && e.installed.vs === 'older' ? 'update' : 'ok') : 'bad') : '' },
      ...(e.nets ? m.entries.filter(x => x.parent === e.id).map(x => ({ id: x.id, name: x.name, sub: true, state: x.ok ? 'ok' : 'bad' })) : []),
    ]),
    ...m.entries.filter(x => x.custom && x.game === game).map(x => ({ id: x.id, name: x.name, sub: false, state: x.ok ? 'ok' : 'bad' })),
  ]);
  const STATE: Record<string, string> = { ok: 'Installato', update: 'Aggiornabile', bad: 'File mancante', busy: 'In corso…' };
  // Le tablebase servono solo agli scacchi.
  const tbHere = $derived(game === 'chess' && !!m);
  const cur = $derived(sel === 'general' || (sel === 'tablebase' && tbHere) || items.some(i => i.id === sel) ? sel : items[0]?.id ?? '');
  const eng = $derived(m?.engines.find(e => e.id === cur));
  const entry = $derived(m?.entries.find(e => e.id === cur));
  const build = $derived(eng && (eng.builds.find(b => b.id === (chosen[eng.id] ?? eng.installed?.build)) ?? eng.builds[0]));
  const needsInstall = $derived(!!eng && !!build && (!eng.installed?.ok || !eng.installed.managed || eng.installed.vs !== 'tested' || build.id !== (eng.installed.build ?? build.id)));

  $effect(() => { if (s.managing && entry?.ok && !entry.options) s.mgr({ t: 'mgr-options', id: entry.id }); });

  const size = (mb?: number) => mb === undefined ? '' : mb >= 1000 ? `${(mb / 1000).toFixed(mb < 10_000 ? 1 : 0).replace('.', ',')} GB` : mb < 10 ? `${mb.toFixed(1).replace('.', ',')} MB` : `${Math.round(mb)} MB`;
  const HASH = [64, 128, 256, 512, 1024, 2048, 4096, 8192];
  const hashes = (v: number | null) => [...new Set([...HASH, ...(v ? [v] : [])])].sort((a, b) => a - b);

  const KNOWN: Record<string, [string, string?]> = {
    UCI_LimitStrength: ['Limita la forza', 'Lo fa giocare al livello Elo scelto qui sotto'],
    UCI_Elo: ['Livello Elo', 'Conta solo se la forza è limitata'],
    'Skill Level': ['Abilità', 'Più bassa, più errori'],
    SyzygyPath: ['Cartella tablebase Syzygy', 'Finali giocati alla perfezione, se hai i file'],
    Contempt: ['Disprezzo per la patta'],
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
  {@const t = task(id)}
  {#if t?.error}
    <p class="err" role="alert">Non riuscito: {t.error} <button class="bare" onclick={() => s.mgr({ t: 'mgr-cancel', id })}>Chiudi</button></p>
  {:else if t}
    <div class="prog">
      <progress value={t.phase.startsWith('Scarico') && t.total ? t.done / t.total : undefined}></progress>
      <span class="num">{t.phase}{t.phase.startsWith('Scarico') && t.total ? ` ${size(t.done / 1e6)} di ${size(t.total / 1e6)}` : '…'}</span>
      <button onclick={() => s.mgr({ t: 'mgr-cancel', id })}>Annulla</button>
    </div>
  {/if}
{/snippet}

{#snippet del(id: string, what: string)}
  <button class:danger={sure === id} onclick={() => remove(id)} onblur={() => (sure = '')}>{sure === id ? what : 'Rimuovi'}</button>
{/snippet}

{#snippet option(e: Entry, o: Opt)}
  {@const [label, hint] = KNOWN[o.name] ?? [o.name]}
  <div class="row">
    <label for="o-{o.name}">{label}{#if hint}<small>{hint}</small>{/if}</label>
    {#if o.type === 'check'}<input id="o-{o.name}" type="checkbox" checked={o.value === 'true'} onchange={ev => setOpt(e.id, o.name, ev.currentTarget)}>
    {:else if o.type === 'spin'}<input id="o-{o.name}" type="number" min={o.min} max={o.max} value={o.value} title={o.min !== undefined ? `Da ${o.min} a ${o.max}` : ''} onchange={ev => setOpt(e.id, o.name, ev.currentTarget)}>
    {:else if o.type === 'combo'}<select id="o-{o.name}" value={o.value} onchange={ev => setOpt(e.id, o.name, ev.currentTarget)}>{#each o.vars ?? [] as v (v)}<option value={v}>{v}</option>{/each}</select>
    {:else}<input id="o-{o.name}" type="text" class="wide" value={o.value} placeholder="Non impostata" onchange={ev => setOpt(e.id, o.name, ev.currentTarget)}>{/if}
  </div>
{/snippet}

{#snippet settings(e: Entry)}
  <section>
    <div class="head"><h3>Impostazioni</h3>{#if changed}<button class="bare link" onclick={() => s.mgr({ t: 'mgr-reset', id: e.id })}>Ripristina predefinite</button>{/if}</div>
    {#if e.fixedNodes}
      <p class="muted">Gioca d'istinto, senza calcolare: è così che imita una persona. Thread e memoria non contano.</p>
    {:else}
      <div class="row"><label for="thr">Thread<small>Automatico: divide quelli comuni fra i motori accesi</small></label>
        <select id="thr" value={String(e.threads ?? '')} onchange={ev => s.mgr({ t: 'mgr-config', id: e.id, threads: ev.currentTarget.value ? Number(ev.currentTarget.value) : null })}>
          <option value="">Automatico</option>{#each { length: m!.cores } as _, i (i)}<option value={String(i + 1)}>{i + 1}</option>{/each}</select></div>
      {#if !e.parent}
        <div class="row"><label for="hsh">Memoria</label>
          <select id="hsh" value={String(e.hash ?? '')} onchange={ev => s.mgr({ t: 'mgr-config', id: e.id, hash: ev.currentTarget.value ? Number(ev.currentTarget.value) : null })}>
            <option value="">Comune ({m!.hash} MB)</option>{#each hashes(e.hash) as h (h)}<option value={String(h)}>{h} MB</option>{/each}</select></div>
      {/if}
    {/if}
    {#if e.optionsError}<p class="err">Non riesco a leggere le opzioni: {e.optionsError}</p>
    {:else if !e.options}{#if e.ok}<p class="muted">Leggo le opzioni del motore…</p>{/if}
    {:else}
      {#each groups.main as o (o.name)}{@render option(e, o)}{/each}
      {#if groups.rest.length}
        <details><summary>Opzioni avanzate ({groups.rest.length})</summary>
          <p class="small muted">Con i nomi originali del motore.</p>
          {#each groups.rest as o (o.name)}{@render option(e, o)}{/each}</details>
      {/if}
    {/if}
  </section>
{/snippet}

<dialog bind:this={dlg} class:titled={titleBar} onclose={() => s.closeManager()} aria-labelledby="mgr-title">
  <header>
    <h1 id="mgr-title">Motori</h1>
    {#if m?.checking}<span class="muted">Cerco le ultime versioni…</span>{/if}
    <button class="close" onclick={() => dlg.close()}>Chiudi</button>
  </header>
  {#if m}
    {#if m.offline}<p class="small muted bar">Non so se ci sono versioni più nuove: {m.offline} Installare funziona comunque.</p>{/if}
    <div class="cols">
      <nav aria-label="Motori">
        {#each items as i (i.id)}
          <button class="item" class:sub={i.sub} aria-current={cur === i.id} onclick={() => pick(i.id)}>
            <span>{i.name}</span>{#if i.state && !i.sub}<small class={i.state}>{STATE[i.state]}</small>{/if}</button>
        {/each}
        <div class="foot">
          {#if m.canPick}<button class="item" disabled={!!task('custom') && !task('custom')?.error} onclick={() => s.pickEngine()}>Aggiungi da file…</button>{/if}
          {@render progress('custom')}
          {#if tbHere}<button class="item" aria-current={cur === 'tablebase'} onclick={() => pick('tablebase')}>
            <span>Tablebase</span>{#if task('tablebase') && !task('tablebase')?.error}<small class="busy">{STATE.busy}</small>{:else if m.tablebase.men}<small class="ok">Fino a {m.tablebase.men} pezzi</small>{/if}</button>{/if}
          <button class="item" aria-current={cur === 'general'} onclick={() => pick('general')}>Impostazioni comuni</button>
        </div>
      </nav>

      <div class="detail">
        {#key cur}
        {#if cur === 'general'}
          <h2>Impostazioni comuni</h2>
          <p class="muted">Valgono per tutti i motori che non hanno un valore proprio.</p>
          <section>
            <div class="row"><label for="g-thr">Thread in totale<small>Divisi fra i motori accesi. Il computer ne ha {m.cores}.</small></label>
              <input id="g-thr" type="number" min="1" max={m.cores} value={m.threads} onchange={e => s.mgr({ t: 'mgr-settings', threads: Number(e.currentTarget.value), hash: m.hash })}></div>
            <div class="row"><label for="g-hsh">Memoria per motore</label>
              <select id="g-hsh" value={String(m.hash)} onchange={e => s.mgr({ t: 'mgr-settings', threads: m.threads, hash: Number(e.currentTarget.value) })}>
                {#each hashes(m.hash) as h (h)}<option value={String(h)}>{h} MB</option>{/each}</select></div>
          </section>
          <p class="small muted path">I file scaricati stanno in {m.dir}</p>
        {:else if cur === 'tablebase'}
          {@const busy = !!task('tablebase') && !task('tablebase')?.error}
          <h2>Tablebase</h2>
          <p>I finali con pochi pezzi, risolti per intero. Con queste i motori di scacchi li giocano alla perfezione, e l'analisi dice se la posizione è vinta o patta. I motori le usano da soli (Maia no: deve sbagliare come una persona).</p>
          <p class="small muted">Tablebase Syzygy di Ronald de Man, libere · scaricate da Lichess, ogni file controllato con il suo SHA-256 · <a href="https://tablebase.lichess.ovh/tables/standard/" target="_blank" rel="noreferrer">Sito</a></p>
          {@render progress('tablebase')}
          {#each m.tablebase.sets as x (x.id)}
            {@const need = m.tablebase.sets.find(y => y.men < x.men && !y.installed)}
            <div class="row net"><div><strong>{x.name}</strong><small>{x.about} · {x.files} file, {size(x.bytes / 1e6)}</small>
              {#if x.installed}<small class="ok">Installate</small>{:else if x.partial}<small>Interrotte: {x.partial} file su {x.files}. Si riprende da lì.</small>{/if}</div>
              {#if !busy}
                {#if !x.installed}<button class:primary={!m.tablebase.men && !need} onclick={() => s.mgr({ t: 'mgr-tb', id: x.id })}>{x.partial ? 'Riprendi' : 'Installa'}{need ? ` (con ${need.name.toLowerCase()})` : ''}</button>{/if}
                {#if x.installed || x.partial}{@render del(`tb-${x.id}`, x.men === Math.min(...m.tablebase.sets.map(y => y.men)) ? 'Rimuovere tutte le tablebase?' : 'Confermi la rimozione?')}{/if}
              {/if}</div>
          {/each}
          <p class="small muted path">Stanno in {m.tablebase.dir}</p>
        {:else if eng}
          <h2>{eng.name}</h2>
          <p>{eng.about}</p>
          <p class="small muted">{eng.installed?.version ? `Versione ${eng.installed.version} · ` : ''}{eng.license} · <a href={eng.home} target="_blank" rel="noreferrer">Pagina del progetto</a></p>
          {#if eng.blocked && !eng.installed}<p class="note">{eng.blocked}</p>{/if}
          {#if eng.installed && !eng.installed.ok}<p class="err">Il file del motore non c'è più: scaricalo di nuovo o rimuovilo.</p>{/if}

          {#if eng.installed?.vs === 'newer'}<p class="note">Stai usando la {eng.installed.version}, non ancora provata con quest'app: quella provata è la {build?.version}.</p>{/if}
          {#if eng.installed?.noEval}<p class="note">Con questa versione "Valore pezzi" non confronta più le case (niente ▲▼), perché Stockfish ha cambiato il modo di fornire quei dati. Tutto il resto funziona.</p>{/if}
          {#if eng.builds.length > 1}
            <div class="row"><label for="bld">Versione per</label>
              <select id="bld" value={build?.id} disabled={!!task(eng.id) && !task(eng.id)?.error} onchange={ev => (chosen = { ...chosen, [eng.id]: ev.currentTarget.value })}>
                {#each eng.builds as x (x.id)}<option value={x.id}>{x.label}</option>{/each}</select></div>
          {/if}
          {@render progress(eng.id)}
          {#if !task(eng.id) || task(eng.id)?.error}
            <div class="act">
              {#if needsInstall && build}
                <button class:primary={!eng.installed?.ok || eng.installed.vs === 'older'} disabled={!build.version} onclick={() => s.mgr({ t: 'mgr-install', id: eng.id, build: build.id })}>
                  {!eng.installed?.ok ? `Installa la ${build.version}` : !eng.installed.managed ? `Scarica la ${build.version} nell'app` : eng.installed.vs === 'newer' ? `Torna alla ${build.version}` : eng.installed.vs === 'older' ? `Aggiorna alla ${build.version}` : `Installa la ${build.version}`}{build.mb ? ` (${size(build.mb)})` : ''}</button>
              {/if}
              {#if eng.nets && !eng.builds.length && m.canPick}<button class:primary={!eng.installed} onclick={() => s.pickEngine()}>{eng.installed ? 'Cambia file…' : 'Indica il file lc0…'}</button>{/if}
              {#if build?.newer && build.newer !== eng.installed?.version}
                <button onclick={() => s.mgr({ t: 'mgr-install', id: eng.id, build: build.id, newer: true })} title="Non ancora provata con quest'app. Puoi tornare indietro quando vuoi.">Prova la {build.newer}{build.newerMb ? ` (${size(build.newerMb)})` : ''}</button>
              {/if}
              {#if eng.installed}{@render del(eng.id, eng.nets ? 'Rimuovere Leela e le sue reti?' : 'Confermi la rimozione?')}{/if}
            </div>
          {/if}

          {#if build?.newer && build.newer !== eng.installed?.version}<p class="small muted">È uscita la {build.newer}, non ancora provata con quest'app. Se qualcosa non va, torni alla {build.version} con un clic.</p>{/if}

          {#if eng.nets}
            {@const ready = !!eng.installed?.ok || eng.builds.length > 0}
            {#each [['forti', 'Reti', 'A Leela serve almeno una rete. Più è grande, più è forte, ma senza scheda video rallenta molto.'], ['umane', 'Reti Maia', 'Giocano come una persona di quel livello, invece di cercare la mossa migliore.']] as [g, title, hint] (g)}
              <section><h3>{title}</h3><p class="small muted">{hint}</p>
                {#if g === 'umane'}
                  {@const todo = m.nets.filter(n => n.group === g && !n.installed && (!task(n.id) || task(n.id)?.error))}
                  <p class="small muted">Con una o più di queste, «Chi la trova?» mostra quanto è probabile ogni mossa per livello.</p>
                  {#if todo.length > 1}<div class="act"><button disabled={!ready} title={ready ? '' : 'Prima serve Leela (lc0)'} onclick={() => { for (const n of todo) s.mgr({ t: 'mgr-net', id: n.id, build: build?.id }); }}>Installale tutte ({size(todo.reduce((a, n) => a + n.mb, 0))})</button></div>{/if}
                {/if}
                {#each m.nets.filter(n => n.group === g) as n (n.id)}
                  <div class="row net"><div><strong>{n.name}</strong>{#if n.recommended}<span class="tag">Consigliata</span>{/if}<small>{n.about} · {size(n.mb)}</small>{@render progress(n.id)}</div>
                    {#if n.installed}<button onclick={() => pick(`net-${n.id}`)}>Apri</button>
                    {:else if !task(n.id) || task(n.id)?.error}<button disabled={!ready} title={ready ? '' : 'Prima serve Leela (lc0)'} onclick={() => s.mgr({ t: 'mgr-net', id: n.id, build: build?.id })}>Installa</button>{/if}</div>
                {/each}</section>
            {/each}
          {:else if entry}{@render settings(entry)}{/if}
        {:else if entry}
          <h2>{entry.name}</h2>
          {#if entry.parent}<p>{m.nets.find(n => n.id === entry.net)?.about}. Usa il programma di Leela.</p>{:else}<p class="small muted path">{entry.path}</p>{/if}
          {#if !entry.ok}<p class="err">Il file non c'è più.</p>{/if}
          <div class="act">{@render del(entry.id, 'Confermi la rimozione?')}</div>
          {@render settings(entry)}
        {:else if game === 'draughts'}
          <h2>Scan</h2>
          <p>Il motore più forte fra quelli liberi per la dama internazionale (di Fabien Letouzey, GPL-3.0). Parla il protocollo Hub: l'app lo traduce da sola.</p>
          <p class="note">Non esce già compilato, quindi non si installa da qui. Su Linux lo prepara <code>scripts/scan-linux.sh</code> (serve Podman); poi «Aggiungi da file…» e scegli il file <code>scan</code>: accanto devono restare <code>scan.ini</code> e la cartella <code>data</code>.</p>
          <p class="small muted"><a href="https://github.com/RoepStoep/scan" target="_blank" rel="noreferrer">Sorgenti di Scan</a></p>
        {/if}
        {/key}
      </div>
    </div>
  {:else}<p class="bar muted">Carico…</p>{/if}
  <!-- Con il gestore aperto il resto della pagina è bloccato: la finestra si deve poter spostare e chiudere lo stesso. -->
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
