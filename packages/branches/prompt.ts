/**
 * Whether the system prompt among `messages` says that tools run in `folder`, as Pi Roam's own section puts it ("Tools
 * run on This device, in <folder>."). The whole path counts: a worktree's begins with its repository's.
 */
export function saysFolder(messages: readonly { readonly role: string }[], folder: string): boolean {
	const prompt = JSON.stringify(messages.filter(({ role }) => role === "system"));
	const said = JSON.stringify(`, in ${folder}.`).slice(1, -1);
	return prompt.includes(`${said}\\n`) || prompt.includes(`${said}"`);
}
