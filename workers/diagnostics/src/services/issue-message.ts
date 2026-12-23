import { browserName, times, users } from './plain.ts';
import type { PlainIssue } from './plain.ts';

// What a problem's Discord message says. The dashboard keeps one message per problem up to date with this
// (issue-discord.ts); the relay posts the same text itself when the dashboard cannot (workers/relay).
export type DiscordEmbed = { title: string; url?: string; description: string; color: number };
export type ProblemMessage = {
  plain: PlainIssue;
  failures: number;
  // Installations known to be affected. Relayed reports have none, so then it is "at least".
  users?: number;
  moreUsers?: boolean;
  lastSeenAt: number;
  versions: string[];
  browsers: string[];
  status?: string;
  fixedIn?: string | null;
  url?: string;
};

const COLORS = { extension: 0xbf4033, check: 0xecd39b, other: 0x8a8a90, solved: 0x8ad09e } as const;

export function problemMessage(value: ProblemMessage): DiscordEmbed {
  const solved = value.status === 'fixed';
  const failed = [`**Απέτυχε ${times(value.failures)}**`,
    ...(value.users ? [value.moreUsers ? `τουλάχιστον ${users(value.users)}` : users(value.users)] : []),
    `τελευταία <t:${Math.floor(value.lastSeenAt / 1000)}:R>`].join(' · ');
  const state = solved ? `✅ **Λύθηκε${value.fixedIn ? ` στην ${value.fixedIn}` : ''}**`
    : value.status === 'ignored' ? '**Το έχεις βάλει να αγνοείται**'
      : value.status === 'regressed' ? `**Ξαναβγήκε${value.fixedIn ? `, είχε λυθεί στην ${value.fixedIn}` : ''}**` : '';
  const where = [value.plain.fault_label, value.versions.join(', '), value.browsers.map(browserName).join(', ')].filter(Boolean).join(' · ');
  return {
    title: value.plain.title,
    ...(value.url ? { url: value.url } : {}),
    description: [state, failed, where, value.url ? `[Άνοιγμα στην εφαρμογή](${value.url})` : ''].filter(Boolean).join('\n'),
    color: solved ? COLORS.solved : COLORS[value.plain.fault]
  };
}
