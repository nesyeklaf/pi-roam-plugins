import type { Permission } from "./plugin.ts";

type Props = { readonly size: number; readonly on?: boolean };

export const Bolt = ({ size, on }: Props) => (
	<svg
		aria-hidden="true"
		data-icon="bolt"
		data-on={on || undefined}
		fill="currentColor"
		height={size}
		viewBox="0 0 24 24"
		width={size}
	>
		<path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" />
	</svg>
);

export const Star = ({ size, on }: Props) => (
	<svg
		aria-hidden="true"
		data-icon="star"
		data-on={on || undefined}
		fill="currentColor"
		height={size}
		viewBox="0 0 24 24"
		width={size}
	>
		<path d="M12 2l2.4 7.6L22 12l-7.6 2.4L12 22l-2.4-7.6L2 12l7.6-2.4z" />
	</svg>
);

const PATHS: Readonly<Record<Permission, string>> = {
	ask: "M12 3l8 3v6c0 4.5-3.2 7.6-8 9-4.8-1.4-8-4.5-8-9V6zM9 12l2.2 2.2L15 10",
	edits: "M4 20l1-4L16 5l3 3L8 19zM14 7l3 3",
	auto: "M4 20L14 10M16 3v4M14 5h4M20 11v4M18 13h4M8 4v2M7 5h2",
	full: "M6 11h12v9H6zM8 11V8a4 4 0 0 1 7.5-2",
};

export const PermissionIcon = ({ size, which }: { readonly size: number; readonly which: Permission }) => (
	<svg
		aria-hidden="true"
		data-icon={which}
		fill="none"
		height={size}
		stroke="currentColor"
		strokeLinecap="round"
		strokeLinejoin="round"
		strokeWidth="2"
		viewBox="0 0 24 24"
		width={size}
	>
		<path d={PATHS[which]} />
	</svg>
);
