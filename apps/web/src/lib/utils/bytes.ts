const STEP = 1_000;
const KB = STEP;
const MB = KB * STEP;
const GB = MB * STEP;

/** A size for reading at a glance: whole units below a gigabyte, one decimal from there. */
export function formatBytes(bytes: number): string {
	if (bytes < STEP) return `${bytes} B`;
	if (Math.round(bytes / KB) < STEP) return `${Math.round(bytes / KB)} KB`;
	if (Math.round(bytes / MB) < STEP) return `${Math.round(bytes / MB)} MB`;
	return `${(bytes / GB).toFixed(1)} GB`;
}
