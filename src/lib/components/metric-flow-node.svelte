<script lang="ts">
	import { Handle, Position, type NodeProps } from '@xyflow/svelte';
	import type { BillingFlowNode } from '$lib/features/reports/flow-graph';

	let { data }: NodeProps<BillingFlowNode> = $props();

	const toneClasses = {
		primary: 'border-primary/40 bg-surface',
		success: 'border-success/50 bg-surface',
		warning: 'border-warning/60 bg-surface',
		error: 'border-error/60 bg-surface',
		neutral: 'border-outline-variant bg-surface'
	};

	const valueClasses = {
		primary: 'text-primary',
		success: 'text-success',
		warning: 'text-warning',
		error: 'text-error',
		neutral: 'text-on-surface'
	};
</script>

<div
	class="min-w-52 max-w-60 rounded-card border px-gutter-md py-gutter-sm shadow-xs {toneClasses[data.tone]}"
>
	<Handle type="target" position={Position.Left} />
	<p class="truncate text-label-sm font-semibold text-on-surface-variant uppercase">
		{data.title}
	</p>
	<p class="tabular-mono mt-0.5 truncate text-mono-md font-semibold {valueClasses[data.tone]}">
		{data.value}
	</p>
	<p class="mt-0.5 truncate text-label-sm text-on-surface-variant">
		{data.subtitle}
	</p>
	<Handle type="source" position={Position.Right} />
</div>
