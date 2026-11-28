<script lang="ts">
  import { ambiguityState, chooseAmbiguityName, cancelAmbiguity } from '../state/namePropagation.svelte';
  import { X } from '@lucide/svelte';

  let customName = $state('');
  let dialogRef = $state<HTMLDialogElement | null>(null);

  $effect(() => {
    if (!dialogRef) return;
    if (ambiguityState.open) {
      customName = '';
      if (!dialogRef.open) dialogRef.showModal();
    } else if (dialogRef.open) {
      dialogRef.close();
    }
  });

  function choose(name: string) {
    const trimmed = name.trim();
    if (!trimmed) return;
    chooseAmbiguityName(trimmed);
  }
</script>

<dialog
  class="ambiguity-dialog"
  bind:this={dialogRef}
  onclick={(e) => { if (e.target === dialogRef) cancelAmbiguity(); }}
  onkeydown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); cancelAmbiguity(); } }}
  onclose={cancelAmbiguity}
>
  {#if ambiguityState.open}
    <div class="dialog-header">
      <h3 class="dialog-title">Choose a title</h3>
      <button class="btn-icon" onclick={cancelAmbiguity} title="Cancel rename">
        <X size={14} />
      </button>
    </div>
    <div class="dialog-body">
      <p class="hint">Multiple move orders produce different titles for this position.</p>
      <div class="candidates">
        {#each ambiguityState.candidates as candidate}
          <button class="candidate-btn" onclick={() => choose(candidate)}>
            {candidate}
          </button>
        {/each}
      </div>
      <div class="custom-row">
        <input
          bind:value={customName}
          class="custom-input"
          placeholder="Custom title…"
          onkeydown={(e) => { if (e.key === 'Enter') { e.preventDefault(); choose(customName); } }}
        />
        <button class="candidate-btn custom-submit" onclick={() => choose(customName)} disabled={!customName.trim()}>
          Use
        </button>
      </div>
    </div>
  {/if}
</dialog>

<style>
  .ambiguity-dialog {
    border: 1px solid var(--border); border-radius: 8px; padding: 0;
    background: var(--bg); color: var(--text); min-width: 320px; max-width: 480px;
    box-shadow: 0 4px 24px rgba(0,0,0,0.2);
  }
  .ambiguity-dialog::backdrop { background: rgba(0,0,0,0.3); }
  .dialog-header {
    display: flex; align-items: center; justify-content: space-between;
    padding: 0.625rem 0.75rem; border-bottom: 1px solid var(--border);
  }
  .dialog-title { margin: 0; font-size: 0.9375rem; font-weight: 600; color: var(--text-h); }
  .dialog-body { padding: 0.75rem; display: flex; flex-direction: column; gap: 0.625rem; }
  .hint { margin: 0; font-size: 0.8125rem; color: var(--muted); }
  .candidates { display: flex; flex-direction: column; gap: 0.375rem; }
  .candidate-btn {
    padding: 0.5rem 0.625rem; border: 1px solid var(--border); border-radius: 6px;
    background: var(--surface1); color: var(--text-h); cursor: pointer;
    font-size: 0.8125rem; font-family: inherit; text-align: left;
  }
  .candidate-btn:hover { border-color: var(--accent); background: var(--surface2); }
  .candidate-btn:disabled { opacity: 0.5; cursor: not-allowed; }
  .custom-row { display: flex; gap: 0.375rem; }
  .custom-input {
    flex: 1; padding: 0.5rem; border: 1px solid var(--border); border-radius: 4px;
    background: var(--bg); color: var(--text-h); font-size: 0.8125rem; font-family: inherit;
    box-sizing: border-box;
  }
  .custom-submit { flex-shrink: 0; text-align: center; }
  .btn-icon {
    background: none; border: none; cursor: pointer; padding: 0.25rem;
    color: var(--muted); border-radius: 4px; display: flex;
  }
  .btn-icon:hover { color: var(--text-h); background: var(--surface2); }
</style>
