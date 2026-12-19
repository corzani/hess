<script lang="ts">
  import { t } from '../../shared/i18n';
  import { s } from '../lib/session.svelte';
  const bar = window.engineBridge?.bar;
</script>

<!-- Only where the title bar is ours, and never on macOS: there the system's three dots stay. As elsewhere, Tab skips them. -->
{#if bar && !bar.native}
  <div class="win">
    <button tabindex="-1" aria-label={t('MINIMIZE')} onclick={() => bar.act('min')}><svg viewBox="0 0 10 10"><path d="M0 5.5H10" /></svg></button>
    <button tabindex="-1" aria-label={t(s.maximized ? 'RESTORE' : 'MAXIMIZE')} onclick={() => bar.act('max')}>
      <svg viewBox="0 0 10 10">{#if s.maximized}<path d="M.5 2.5H7.5V9.5H.5ZM2.5 2.5V.5H9.5V7.5H7.5" />{:else}<path d="M.5 .5H9.5V9.5H.5Z" />{/if}</svg></button>
    <button tabindex="-1" class="x" aria-label={t('CLOSE_WINDOW')} onclick={() => bar.act('close')}><svg viewBox="0 0 10 10"><path d="M.5 .5L9.5 9.5M9.5 .5L.5 9.5" /></svg></button>
  </div>
{/if}

<style>
  .win { display: flex; align-self: stretch; height: var(--tb); }
  button { width: 44px; border: 0; border-radius: 0; background: none; padding: 0; display: grid; place-items: center; color: var(--ink2); }
  button:hover { background: var(--sunken); color: var(--ink); } .x:hover { background: #c42b1c; color: #fff; }
  svg { width: 10px; height: 10px; fill: none; stroke: currentColor; overflow: visible; }
</style>
