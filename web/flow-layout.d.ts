import type { DashboardNode, Workstream } from '../src/dashboard-observe.ts';
import type { ConsoleQueueItem, ConsoleRequest, ConsoleSession } from '../src/console-types.ts';

export interface FlowBox { x: number; y: number; w: number; h: number; kind: 'you' | 'root' | 'branch' | 'leaf' | 'summary'; lane: string }
export interface FlowLane { id: string; top: number; height: number; open: boolean; members: number; needs: boolean }
export interface FlowLayout { boxes: Map<string, FlowBox>; links: [string, string][]; lanes: FlowLane[]; width: number; height: number }
export interface FlowView { open?: Record<string, boolean | undefined>; hot?: Set<string>; focus?: boolean }
export interface QueueEntry {
  id: string;
  kind: 'approval' | 'question' | 'fault' | 'attention';
  label: string;
  rank: number;
  nodeId: string;
  workstreamId: string;
  sessionId?: string;
  runId?: string;
  title: string;
  who: string;
  stream: string;
  /** Project of the entry's workstream; empty when workstreams were not passed. */
  project: string;
  since: string;
  request?: ConsoleRequest;
}
export type QueueOrder = 'urgency' | 'oldest' | 'stream';

export const SIZES: Record<FlowBox['kind'], [number, number]>;
export function layoutFlow(nodes: DashboardNode[], workstreams: Workstream[], view?: FlowView): FlowLayout;
export function edgePath(a: FlowBox, b: FlowBox): string;
/** Comparator over ISO times: newest first, in five-minute steps. */
export function newerFirst(a: string, b: string): number;
export function buildQueue(nodes: DashboardNode[], sessions?: ConsoleSession[], requests?: ConsoleQueueItem[], workstreams?: Workstream[]): QueueEntry[];
export function entryMark(entry: QueueEntry): string;
export function splitSeen(entries: QueueEntry[], seen?: { entries?: Iterable<string>; streams?: Iterable<string> }): { open: QueueEntry[]; dismissed: QueueEntry[] };
export function sortQueue(items: QueueEntry[], order?: QueueOrder): QueueEntry[];
