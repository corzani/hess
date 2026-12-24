<script lang="ts">
  import { s } from '../lib/session.svelte';
  import { dragBar } from '../lib/winbar';
  import WinButtons from './WinButtons.svelte';
  import { APP_NAME, t } from '../../shared/i18n';
  import { appUpdate } from '../lib/appupdate.svelte';

  /** Before the game picker: the app looking for and installing its new version (lib/appupdate), and the app's own
   *  engines updating by themselves (Manager.updateOurs). */
  const titleBar = window.engineBridge?.bar;
  const MB = (b: number) => `${(b / 1e6).toFixed(b < 1e7 ? 1 : 0)} MB`;
  const failed = $derived(s.startup.filter(x => x.state === 'failed'));
  const u = $derived(appUpdate.state);
</script>

<div class="startup" class:titled={titleBar}>
  {#if titleBar}<header use:dragBar={titleBar}><span class="app">{APP_NAME}</span><WinButtons /></header>{/if}
  <main aria-busy={failed.length < s.startup.length || u.t === 'checking' || u.t === 'installing'}>
    {#if u.t !== 'checking' || appUpdate.slow || s.startup.length}<h1>{t('GETTING_HESS_READY')}</h1>{/if}
    <ul>
      {#if u.t === 'checking' && appUpdate.slow}
        <li><strong>{t('LOOKING_FOR_NEW_VERSION')}</strong><progress></progress></li>
      {:else if u.t === 'installing'}
        <li>
          <strong>{t('UPDATING_NAME', { name: `${APP_NAME} ${u.version}` })}</strong>
          <div class="prog">
            <progress value={u.total ? u.done / u.total : undefined}></progress>
            {#if u.total}<span class="num">{t('DONE_OF_TOTAL', { done: MB(u.done), total: MB(u.total) })}</span>{/if}
          </div>
          <small class="muted">{t('THEN_HESS_STARTS_AGAIN')}</small>
        </li>
      {:else if u.t === 'manual'}
        <li>
          <strong>{t('NAME_V_IS_OUT', { name: APP_NAME, v: u.version })}</strong>
          <p>{t('THIS_COPY_CANNOT_UPDATE')} <a href={u.url} target="_blank" rel="noreferrer">{t('RELEASE_PAGE')}</a></p>
          <div class="act"><button class="primary" onclick={() => appUpdate.dismiss()}>{t('CONTINUE')}</button></div>
        </li>
      {:else if u.t === 'failed'}
        <li>
          <strong>{t('UPDATING_NAME', { name: `${APP_NAME} ${u.version}` })}</strong>
          <p class="bad" role="alert">{t('FAILED')} {u.error}</p>
          <div class="act">
            <button class="primary" onclick={() => appUpdate.install(u.version)}>{t('TRY_AGAIN')}</button>
            <button onclick={() => appUpdate.dismiss()}>{t('CONTINUE_WITHOUT_UPDATING')}</button>
          </div>
        </li>
      {/if}
      {#each s.startup as job (job.id)}
        <li>
          <strong>{t('UPDATING_NAME', { name: job.label })}</strong>
          {#if job.state === 'failed'}
            <p class="bad" role="alert">{t('FAILED')} {job.error}</p>
            <div class="act">
              <button class="primary" onclick={() => s.mgr({ t: 'mgr-install', id: job.id })}>{t('TRY_AGAIN')}</button>
              <button onclick={() => s.mgr({ t: 'mgr-cancel', id: job.id })}>{t('CONTINUE_WITHOUT_UPDATING')}</button>
            </div>
          {:else}
            {@const counting = job.phase.startsWith('DOWNLOADING') && job.total > 0}
            <div class="prog">
              <progress value={counting ? job.done / job.total : undefined}></progress>
              <span class="num">{t(job.phase)}{counting ? ` ${t('DONE_OF_TOTAL', { done: MB(job.done), total: MB(job.total) })}` : '…'}</span>
              <button onclick={() => s.mgr({ t: 'mgr-cancel', id: job.id })}>{t('SKIP')}</button>
            </div>
          {/if}
        </li>
      {/each}
    </ul>
    {#if s.startup.length}<p class="muted">{t('OUR_ENGINES_FOLLOW_THE_APP')}</p>{/if}
  </main>
</div>

<style>
  .startup { min-height: 100vh; display: flex; flex-direction: column; }
  header { display: flex; align-items: center; height: var(--tb); padding-left: 14px; border-bottom: 1px solid var(--line); background: var(--surface); user-select: none; }
  .app { flex: 1; font-weight: 600; color: var(--ink2); }
  main { flex: 1; display: grid; align-content: center; justify-items: center; gap: 18px; padding: 24px; }
  h1 { margin: 0; font-size: 24px; font-weight: 650; }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 14px; width: min(520px, 100%); }
  li p { margin: 0; }
  li { display: grid; gap: 8px; padding: 14px 16px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface); }
  .prog, .act { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; font-size: 13px; }
  progress { flex: 1; min-width: 120px; accent-color: var(--accent); }
  .muted { color: var(--ink2); margin: 0; max-width: 520px; text-align: center; } .bad { color: var(--bad); margin: 0; }
</style>
