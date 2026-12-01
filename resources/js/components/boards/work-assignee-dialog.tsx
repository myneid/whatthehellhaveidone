import { router, usePage } from '@inertiajs/react';
import { Bot, User } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import type { WorkAssignmentContext } from '@/lib/board-list-utils';
import { withCurrentUserFirst } from '@/lib/board-member-lists';
import type { Card } from '@/types/app';
import { assignWork } from '@/actions/App/Http/Controllers/GithubController';

export type AssignableMember = {
    id: number;
    name: string;
    avatar: string | null;
};

type Props = {
    card: Card | null;
    assignableMembers: AssignableMember[];
    context: WorkAssignmentContext | null;
    open: boolean;
    onClose: () => void;
};

export function WorkAssigneeDialog({
    card,
    assignableMembers,
    context,
    open,
    onClose,
}: Props) {
    const { auth } = usePage().props;
    const currentUserId = auth.user?.id;
    const [mode, setMode] = useState<'copilot' | 'user'>('copilot');
    const [userId, setUserId] = useState<string>('');
    const [submitting, setSubmitting] = useState(false);

    function handleClose() {
        if (submitting) {
            return;
        }

        setMode('copilot');
        setUserId('');
        onClose();
    }

    function submit() {
        if (!card) {
            return;
        }

        if (mode === 'user' && !userId) {
            return;
        }

        setSubmitting(true);

        router.post(
            assignWork(card).url,
            {
                mode,
                user_id: mode === 'user' ? Number(userId) : null,
            },
            {
                preserveScroll: true,
                onFinish: () => {
                    setSubmitting(false);
                    setMode('copilot');
                    setUserId('');
                    onClose();
                },
            },
        );
    }

    const canSubmit =
        mode === 'copilot' || (mode === 'user' && userId !== '');

    const prNumber = card?.github_link?.pull_request_number;
    const cardLabel = card ? `"${card.title}"` : null;
    const isReview = context === 'review';
    const title = isReview ? 'Who should review this?' : 'Who should work on this?';
    const description = (() => {
        if (!cardLabel) {
            return isReview
                ? 'Choose who should review this card on GitHub.'
                : 'Choose who should work on this card on GitHub.';
        }

        if (isReview) {
            const reviewLabel = prNumber
                ? `${cardLabel} (PR #${prNumber})`
                : cardLabel;

            return `${reviewLabel} is in Review. Choose who should handle the GitHub issue and pull request.`;
        }

        return `${cardLabel} is in In Progress. Choose whether Copilot or a teammate should handle this on GitHub.`;
    })();

    return (
        <Dialog open={open} onOpenChange={(isOpen) => !isOpen && handleClose()}>
            <DialogContent className="max-w-md">
                <DialogHeader>
                    <DialogTitle>{title}</DialogTitle>
                    <DialogDescription>{description}</DialogDescription>
                </DialogHeader>

                <div className="space-y-4">
                    <div className="grid gap-2">
                        <label className="flex cursor-pointer items-start gap-3 rounded-md border p-3 has-checked:border-primary has-checked:bg-muted/50">
                            <input
                                type="radio"
                                name="work-mode"
                                value="copilot"
                                checked={mode === 'copilot'}
                                onChange={() => setMode('copilot')}
                                className="mt-1"
                            />
                            <span className="space-y-1">
                                <span className="flex items-center gap-2 text-sm font-medium">
                                    <Bot className="h-4 w-4" />
                                    GitHub Copilot
                                </span>
                                <span className="block text-xs text-muted-foreground">
                                    Copilot takes the GitHub issue and requests automatic
                                    code review on the pull request.
                                </span>
                            </span>
                        </label>

                        <label className="flex cursor-pointer items-start gap-3 rounded-md border p-3 has-checked:border-primary has-checked:bg-muted/50">
                            <input
                                type="radio"
                                name="work-mode"
                                value="user"
                                checked={mode === 'user'}
                                onChange={() => setMode('user')}
                                className="mt-1"
                            />
                            <span className="space-y-1">
                                <span className="flex items-center gap-2 text-sm font-medium">
                                    <User className="h-4 w-4" />
                                    Team member
                                </span>
                                <span className="block text-xs text-muted-foreground">
                                    Assigns the card to a teammate on the board. Copilot
                                    will not review the pull request.
                                </span>
                            </span>
                        </label>
                    </div>

                    {mode === 'user' && (
                        <div className="space-y-1.5">
                            <label
                                htmlFor="work-assignee"
                                className="text-xs font-medium uppercase text-muted-foreground"
                            >
                                Assign card to
                            </label>
                            <select
                                id="work-assignee"
                                value={userId}
                                onChange={(e) => setUserId(e.target.value)}
                                className="border-input bg-background w-full rounded-md border px-3 py-2 text-sm"
                            >
                                <option value="">Select a team member…</option>
                                {withCurrentUserFirst(
                                    assignableMembers,
                                    currentUserId,
                                ).map((member) => (
                                    <option key={member.id} value={member.id}>
                                        {member.name}
                                        {member.id === currentUserId
                                            ? ' (you)'
                                            : ''}
                                    </option>
                                ))}
                            </select>
                            {assignableMembers.length === 0 && (
                                <p className="text-xs text-muted-foreground">
                                    Add board members before you can assign the card.
                                </p>
                            )}
                        </div>
                    )}
                </div>

                <DialogFooter>
                    <Button
                        type="button"
                        variant="outline"
                        onClick={handleClose}
                        disabled={submitting}
                    >
                        Not now
                    </Button>
                    <Button
                        type="button"
                        onClick={submit}
                        disabled={!canSubmit || submitting}
                    >
                        {submitting ? 'Saving…' : 'Apply'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
