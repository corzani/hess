<script lang="ts">
  import { t } from '../../shared/i18n';
  // No properties: just the drawing.
</script>

<!-- Open book: the move is theory (it is in the openings list). -->
<svg class="theory" viewBox="0 0 16 16" width="11" height="11" role="img" aria-label={t('THEORY')}><title>{t('THEORY')}</title>
  <path d="M8 3.5C6.6 2.4 4.4 2 1.5 2.2v10.3c2.9-.2 5.1.2 6.5 1.3 1.4-1.1 3.6-1.5 6.5-1.3V2.2C11.6 2 9.4 2.4 8 3.5Zm0 0v10.3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>
</svg>

<style>
  .theory { display: inline-block; vertical-align: -1px; margin-left: 3px; color: var(--ink3); flex: none; }
  :global(.cur) .theory { color: inherit; opacity: .85; }
</style>
