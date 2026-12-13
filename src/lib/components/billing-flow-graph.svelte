<script lang="ts">
	import { Background, Controls, MiniMap, SvelteFlow, type Edge } from '@xyflow/svelte';
	import '@xyflow/svelte/dist/style.css';
	import type { BillingFlowNode } from '$lib/features/reports/flow-graph';
	import MetricFlowNode from './metric-flow-node.svelte';

	let {
		initialNodes,
		initialEdges,
		heightClass = 'h-[clamp(24rem,56vh,36rem)]'
	}: {
		initialNodes: BillingFlowNode[];
		initialEdges: Edge[];
		heightClass?: string;
	} = $props();

	const nodeTypes = {
		metric: MetricFlowNode
	};

	let nodes = $state.raw<BillingFlowNode[]>([]);
	let edges = $state.raw<Edge[]>([]);

	$effect(() => {
		nodes = initialNodes;
		edges = initialEdges;
	});
</script>

<div class="{heightClass} w-full overflow-hidden rounded-card border border-outline-variant bg-surface-container-low">
	<SvelteFlow bind:nodes bind:edges {nodeTypes} fitView minZoom={0.45} maxZoom={1.6}>
		<Background />
		<Controls />
		<MiniMap pannable zoomable />
	</SvelteFlow>
</div>
