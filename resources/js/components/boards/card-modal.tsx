import { router, useForm, usePage } from '@inertiajs/react';
import {
    ArrowRight,
    Calendar,
    CheckSquare,
    Clock3,
    ExternalLink,
    Github,
    Image,
    MessageSquare,
    Paperclip,
    Pencil,
    Reply,
    Tag,
    Trash2,
    User,
    UserPlus,
    X,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
    assignToCopilot,
    openIssue,
} from '@/actions/App/Http/Controllers/GithubController';
import { MentionTextField } from '@/components/mention-text-field';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { useMentionableMembersForBoard } from '@/hooks/use-board-collaborators';
import type { MentionableUser } from '@/hooks/use-mention-autocomplete';
import {
    resolveAssignableMembers,
    withCurrentUserFirst,
} from '@/lib/board-member-lists';
import { formatCardNumber } from '@/lib/card-utils';
import * as attachmentRoutes from '@/routes/attachments';
import * as cards from '@/routes/cards';
import * as cardAttachments from '@/routes/cards/attachments';
import * as cardComments from '@/routes/cards/comments';
import * as cardLabels from '@/routes/cards/labels';
import * as checklistItemRoutes from '@/routes/checklist-items';
import * as commentRoutes from '@/routes/comments';
import * as workLog from '@/routes/work-log';
import type {
    Board,
    BoardList,
    Card,
    CardAttachment,
    CardComment,
    Label,
    GithubRepository,
} from '@/types/app';

type Props = {
    card: Card;
    board: Board;
    lists: BoardList[];
    mentionableMembers: MentionableUser[];
    assignableMembers?: MentionableUser[];
    isMoving: boolean;
    onMoveToList: (list: BoardList) => void;
    open: boolean;
    onClose: () => void;
};

const PRIORITY_COLORS: Record<string, string> = {
    none: 'bg-gray-100 text-gray-700',
    low: 'bg-blue-100 text-blue-700',
    medium: 'bg-yellow-100 text-yellow-700',
    high: 'bg-orange-100 text-orange-700',
    critical: 'bg-red-100 text-red-700',
};

function formatDate(dateStr: string | null): string {
    if (!dateStr) {
        return '';
    }

    return new Date(dateStr).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
    });
}

function formatTimestamp(dateStr: string | null): string {
    if (!dateStr) {
        return '';
    }

    return new Date(dateStr).toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
    });
}

function formatDuration(seconds: number): string {
    if (seconds < 60) {
        return `${seconds}s`;
    }

    if (seconds < 3600) {
        return `${Math.floor(seconds / 60)}m`;
    }

    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);

    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
}

function ChecklistProgress({ items }: { items: { is_completed: boolean }[] }) {
    if (items.length === 0) {
        return null;
    }

    const done = items.filter((i) => i.is_completed).length;
    const pct = Math.round((done / items.length) * 100);

    return (
        <div className="flex items-center gap-2">
            <div className="h-2 flex-1 rounded-full bg-muted">
                <div
                    className="h-full rounded-full bg-primary transition-all"
                    style={{ width: `${pct}%` }}
                />
            </div>
            <span className="text-xs text-muted-foreground">{pct}%</span>
        </div>
    );
}

function CommentForm({
    cardId,
    boardMembers,
    parentId,
    placeholder = 'Add a comment... use @ to mention',
    onSuccess,
}: {
    cardId: number;
    boardMembers: MentionableUser[];
    parentId?: number;
    placeholder?: string;
    onSuccess?: () => void;
}) {
    const form = useForm({
        body: '',
        parent_id: parentId ?? null,
    });

    function submit(e: React.FormEvent) {
        e.preventDefault();
        form.post(cardComments.store(cardId).url, {
            onSuccess: () => {
                form.reset();
                onSuccess?.();
            },
        });
    }

    return (
        <form onSubmit={submit} className="flex gap-2">
            <MentionTextField
                members={boardMembers}
                value={form.data.body}
                onValueChange={(body) => form.setData('body', body)}
                placeholder={placeholder}
                className="flex-1"
            />
            <Button
                type="submit"
                size="sm"
                disabled={form.processing || !form.data.body.trim()}
            >
                Post
            </Button>
        </form>
    );
}

function commentAuthorInitial(comment: CardComment): string {
    return (comment.user?.name?.charAt(0) ?? '?').toUpperCase();
}

function getCommentReplies(
    comments: CardComment[] | undefined,
    parentId: number,
): CardComment[] {
    return (comments ?? []).filter((comment) => comment.parent_id === parentId);
}

function getTopLevelComments(comments: CardComment[] | undefined): CardComment[] {
    return (comments ?? []).filter((comment) => !comment.parent_id);
}

function CommentItem({
    comment,
    cardId,
    allComments,
    boardMembers,
    currentUserId,
    isSuperAdmin,
    depth = 0,
}: {
    comment: CardComment;
    cardId: number;
    allComments?: CardComment[];
    boardMembers: MentionableUser[];
    currentUserId: number | undefined;
    isSuperAdmin: boolean;
    depth?: number;
}) {
    const canEdit = currentUserId === comment.user_id;
    const canDelete = canEdit || isSuperAdmin;
    const [editing, setEditing] = useState(false);
    const [replying, setReplying] = useState(false);
    const [body, setBody] = useState(comment.body);
    const replies = getCommentReplies(allComments, comment.id);
    const isEdited =
        Boolean(comment.updated_at) &&
        Boolean(comment.created_at) &&
        comment.updated_at !== comment.created_at;

    function save() {
        const trimmed = body.trim();

        if (!trimmed) {
            return;
        }

        if (trimmed !== comment.body) {
            router.patch(
                commentRoutes.update(comment.id).url,
                { body: trimmed },
                {
                    preserveScroll: true,
                    onSuccess: () => setEditing(false),
                },
            );

            return;
        }

        setEditing(false);
    }

    function cancel() {
        setBody(comment.body);
        setEditing(false);
    }

    function deleteComment() {
        router.delete(commentRoutes.destroy(comment.id).url, {
            preserveScroll: true,
        });
    }

    return (
        <div className={depth > 0 ? 'ml-6 border-l border-border pl-3' : undefined}>
            <div className="flex gap-2">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-medium text-primary-foreground">
                {commentAuthorInitial(comment)}
            </div>
            <div className="flex-1 rounded-lg bg-muted px-3 py-2">
                <div className="mb-0.5 flex items-center justify-between">
                    <span className="text-xs font-medium">
                        {comment.user?.name}
                    </span>
                    <div className="flex items-center gap-1">
                        <time
                            dateTime={comment.created_at}
                            className="text-xs text-muted-foreground"
                            title={comment.created_at}
                        >
                            {formatTimestamp(comment.created_at)}
                        </time>
                        {isEdited ? (
                            <span className="text-xs text-muted-foreground">
                                (edited)
                            </span>
                        ) : null}
                        {!editing ? (
                            <button
                                type="button"
                                onClick={() => {
                                    setReplying((open) => !open);
                                    setEditing(false);
                                }}
                                className="text-muted-foreground hover:text-foreground"
                                title="Reply to comment"
                            >
                                <Reply className="h-3 w-3" />
                            </button>
                        ) : null}
                        {canEdit && !editing ? (
                            <button
                                type="button"
                                onClick={() => setEditing(true)}
                                className="text-muted-foreground hover:text-foreground"
                                title="Edit comment"
                            >
                                <Pencil className="h-3 w-3" />
                            </button>
                        ) : null}
                        {canDelete ? (
                            <button
                                type="button"
                                onClick={deleteComment}
                                className="text-muted-foreground hover:text-destructive"
                                title="Delete comment"
                            >
                                <X className="h-3 w-3" />
                            </button>
                        ) : null}
                    </div>
                </div>
                {editing ? (
                    <div className="space-y-2">
                        <MentionTextField
                            multiline
                            members={boardMembers}
                            value={body}
                            onValueChange={setBody}
                            rows={3}
                            placeholder="Edit comment... use @ to mention"
                            autoFocus
                        />
                        <div className="flex gap-2">
                            <Button
                                size="sm"
                                onClick={save}
                                disabled={!body.trim()}
                            >
                                Save
                            </Button>
                            <Button
                                size="sm"
                                variant="ghost"
                                onClick={cancel}
                            >
                                Cancel
                            </Button>
                        </div>
                    </div>
                ) : (
                    <p
                        className={`text-sm whitespace-pre-wrap ${canEdit ? 'cursor-pointer rounded-sm hover:bg-background/60' : ''}`}
                        onClick={() => {
                            if (canEdit) {
                                setEditing(true);
                            }
                        }}
                    >
                        {comment.body}
                    </p>
                )}
                {replying ? (
                    <div className="mt-2 space-y-2">
                        <CommentForm
                            cardId={cardId}
                            boardMembers={boardMembers}
                            parentId={comment.id}
                            placeholder={`Reply to ${comment.user?.name ?? 'comment'}...`}
                            onSuccess={() => setReplying(false)}
                        />
                        <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => setReplying(false)}
                        >
                            Cancel
                        </Button>
                    </div>
                ) : null}
            </div>
            </div>
            {replies.length > 0 ? (
                <div className="mt-3 space-y-3">
                    {replies.map((reply) => (
                        <CommentItem
                            key={reply.id}
                            comment={reply}
                            cardId={cardId}
                            allComments={allComments}
                            boardMembers={boardMembers}
                            currentUserId={currentUserId}
                            isSuperAdmin={isSuperAdmin}
                            depth={depth + 1}
                        />
                    ))}
                </div>
            ) : null}
        </div>
    );
}

function LabelPicker({ card, board }: { card: Card; board: Board }) {
    const attachedIds = new Set((card.labels ?? []).map((l) => l.id));

    function toggle(label: Label) {
        if (attachedIds.has(label.id)) {
            router.delete(
                cardLabels.detach({ card: card.id, label: label.id }).url,
                { preserveScroll: true },
            );
        } else {
            router.post(
                cardLabels.attach(card).url,
                { label_id: label.id },
                { preserveScroll: true },
            );
        }
    }

    const boardLabels = board.labels ?? [];

    if (boardLabels.length === 0) {
        return null;
    }

    return (
        <div>
            <p className="mb-1.5 flex items-center gap-1 text-xs font-medium text-muted-foreground uppercase">
                <Tag className="h-3 w-3" /> Labels
            </p>
            <div className="flex flex-wrap gap-1.5">
                {boardLabels.map((label) => {
                    const active = attachedIds.has(label.id);

                    return (
                        <button
                            key={label.id}
                            type="button"
                            onClick={() => toggle(label)}
                            className={`rounded-full px-2.5 py-0.5 text-xs font-medium transition-opacity ${active ? 'opacity-100' : 'opacity-30 hover:opacity-60'}`}
                            style={{
                                backgroundColor: label.color,
                                color: '#fff',
                            }}
                            title={
                                active
                                    ? `Remove ${label.name}`
                                    : `Add ${label.name}`
                            }
                        >
                            {label.name}
                        </button>
                    );
                })}
            </div>
        </div>
    );
}

function AssigneePicker({
    card,
    assignableMembers,
    currentUserId,
}: {
    card: Card;
    assignableMembers: MentionableUser[];
    currentUserId: number | undefined;
}) {
    const assignees = card.assignees ?? [];
    const assignedIds = new Set(assignees.map((user) => user.id));
    const unassignedMembers = withCurrentUserFirst(
        assignableMembers.filter((member) => !assignedIds.has(member.id)),
        currentUserId,
    );
    const canAssignSelf = unassignedMembers.some(
        (member) => member.id === currentUserId,
    );

    function assign(userId: number) {
        router.post(
            cards.assign(card).url,
            { user_id: userId },
            {
                preserveScroll: true,
                onError: (errors) =>
                    toast.error(errors.user_id ?? 'Could not assign the card.'),
            },
        );
    }

    function unassign(userId: number) {
        router.delete(cards.unassign({ card: card.id, user: userId }).url, {
            preserveScroll: true,
        });
    }

    if (assignees.length === 0 && unassignedMembers.length === 0) {
        return null;
    }

    return (
        <div>
            <p className="mb-1.5 flex items-center gap-1 text-xs font-medium text-muted-foreground uppercase">
                <User className="h-3 w-3" /> Assignees
            </p>
            {assignees.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-2">
                    {assignees.map((user) => (
                        <div
                            key={user.id}
                            className="flex items-center gap-1.5 rounded-full border py-0.5 pr-1 pl-0.5"
                        >
                            {user.avatar ? (
                                <img
                                    src={user.avatar}
                                    alt={user.name}
                                    className="h-6 w-6 rounded-full"
                                />
                            ) : (
                                <div className="flex h-6 w-6 items-center justify-center rounded-full bg-primary text-xs font-medium text-primary-foreground">
                                    {user.name.charAt(0).toUpperCase()}
                                </div>
                            )}
                            <span className="text-sm">
                                {user.name}
                                {user.id === currentUserId ? ' (you)' : ''}
                            </span>
                            <button
                                type="button"
                                onClick={() => unassign(user.id)}
                                className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                                title={`Unassign ${user.name}`}
                                aria-label={`Unassign ${user.name}`}
                            >
                                <X className="h-3 w-3" />
                            </button>
                        </div>
                    ))}
                </div>
            )}
            {unassignedMembers.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                    {canAssignSelf && currentUserId !== undefined && (
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => assign(currentUserId)}
                        >
                            <UserPlus className="mr-1 h-3.5 w-3.5" />
                            Assign to me
                        </Button>
                    )}
                    <select
                        aria-label="Add assignee"
                        value=""
                        onChange={(e) => {
                            if (e.target.value !== '') {
                                assign(Number(e.target.value));
                            }
                        }}
                        className="rounded-md border border-input bg-background px-2 py-1 text-sm"
                    >
                        <option value="">Add assignee…</option>
                        {unassignedMembers.map((member) => (
                            <option key={member.id} value={member.id}>
                                {member.name}
                                {member.id === currentUserId ? ' (you)' : ''}
                            </option>
                        ))}
                    </select>
                </div>
            )}
        </div>
    );
}

function GitHubIssueSection({ card, board }: { card: Card; board: Board }) {
    const link = card.github_link;
    const repositories = useMemo(
        () => board.github_repositories ?? [],
        [board.github_repositories],
    );
    const hasConnectedRepository = repositories.length > 0;
    const [assigning, setAssigning] = useState(false);
    const [creating, setCreating] = useState(false);
    const [repositoryId, setRepositoryId] = useState('');

    const selectedRepositoryId =
        repositoryId !== ''
            ? Number(repositoryId)
            : (repositories[0]?.id ?? null);

    if (!link && !hasConnectedRepository) {
        return null;
    }

    function createIssue() {
        if (selectedRepositoryId === null) {
            return;
        }

        setCreating(true);

        router.post(
            openIssue(card).url,
            { github_repository_id: selectedRepositoryId },
            {
                preserveScroll: true,
                onFinish: () => {
                    setCreating(false);
                    router.reload({
                        only: ['board'],
                        preserveScroll: true,
                        preserveState: true,
                    });
                },
            },
        );
    }

    function assignToCopilot() {
        setAssigning(true);
        router.post(
            assignToCopilot(card).url,
            {},
            {
                preserveScroll: true,
                onFinish: () => setAssigning(false),
            },
        );
    }

    const sectionLabel = (
        <p className="mb-1.5 flex items-center gap-1 text-xs font-medium text-muted-foreground uppercase">
            <Github className="h-3 w-3" />
            GitHub Issue
        </p>
    );

    if (!link) {
        return (
            <div>
                {sectionLabel}
                <div className="flex flex-wrap items-center gap-2">
                    {repositories.length > 1 && (
                        <select
                            value={
                                repositoryId ||
                                String(repositories[0]?.id ?? '')
                            }
                            onChange={(e) => setRepositoryId(e.target.value)}
                            className="border-input bg-background h-8 rounded-md border px-2 text-sm"
                        >
                            {repositories.map(
                                (repository: GithubRepository) => (
                                    <option
                                        key={repository.id}
                                        value={repository.id}
                                    >
                                        {repository.full_name}
                                    </option>
                                ),
                            )}
                        </select>
                    )}
                    <Button
                        size="sm"
                        variant="outline"
                        className="h-8"
                        onClick={createIssue}
                        disabled={creating || selectedRepositoryId === null}
                    >
                        {creating ? 'Creating…' : 'Create GitHub issue'}
                    </Button>
                </div>
                <p className="mt-1.5 text-xs text-muted-foreground">
                    Opens an issue on GitHub using this card&apos;s title and
                    description.
                </p>
            </div>
        );
    }

    return (
        <div>
            {sectionLabel}
            <div className="flex flex-wrap items-center gap-2">
                <a
                    href={link.issue_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-sm transition-colors hover:bg-muted"
                    onClick={(e) => e.stopPropagation()}
                >
                    <span className="font-medium">#{link.issue_number}</span>
                    <span
                        className={`rounded-full px-2 py-0.5 text-xs font-medium capitalize ${
                            link.state === 'open'
                                ? 'bg-green-100 text-green-700'
                                : 'bg-purple-100 text-purple-700'
                        }`}
                    >
                        {link.state}
                    </span>
                    <ExternalLink className="h-3 w-3 text-muted-foreground" />
                </a>
                {link.pull_request_number && (
                    <a
                        href={link.pull_request_url ?? '#'}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-sm transition-colors hover:bg-muted"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <span className="font-medium">
                            PR #{link.pull_request_number}
                        </span>
                        <span
                            className={`rounded-full px-2 py-0.5 text-xs font-medium capitalize ${
                                link.pull_request_state === 'open'
                                    ? 'bg-green-100 text-green-700'
                                    : 'bg-purple-100 text-purple-700'
                            }`}
                        >
                            {link.pull_request_state ?? 'open'}
                        </span>
                        <ExternalLink className="h-3 w-3 text-muted-foreground" />
                    </a>
                )}
                <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-xs"
                    onClick={assignToCopilot}
                    disabled={assigning}
                    title="Assign this issue to the GitHub Copilot coding agent"
                >
                    {assigning ? 'Assigning…' : 'Assign to Copilot'}
                </Button>
            </div>
        </div>
    );
}

function AttachmentsSection({ card }: { card: Card }) {
    const fileRef = useRef<HTMLInputElement>(null);
    const [uploading, setUploading] = useState(false);
    const [previewImage, setPreviewImage] = useState<CardAttachment | null>(null);
    const [pendingFile, setPendingFile] = useState<File | null>(null);
    const [pendingPreviewUrl, setPendingPreviewUrl] = useState<string | null>(
        null,
    );

    function clearPending() {
        if (pendingPreviewUrl) {
            URL.revokeObjectURL(pendingPreviewUrl);
        }

        setPendingFile(null);
        setPendingPreviewUrl(null);

        if (fileRef.current) {
            fileRef.current.value = '';
        }
    }

    function selectFile(e: React.ChangeEvent<HTMLInputElement>) {
        const file = e.target.files?.[0];

        if (!file) {
            return;
        }

        if (pendingPreviewUrl) {
            URL.revokeObjectURL(pendingPreviewUrl);
        }

        setPendingFile(file);
        setPendingPreviewUrl(
            file.type.startsWith('image/') ? URL.createObjectURL(file) : null,
        );
    }

    function uploadPendingFile() {
        if (!pendingFile) {
            return;
        }

        setUploading(true);
        const data = new FormData();
        data.append('file', pendingFile);
        router.post(cardAttachments.store(card).url, data as any, {
            preserveScroll: true,
            onFinish: () => {
                setUploading(false);
                clearPending();
            },
        });
    }

    function remove(attachment: CardAttachment) {
        router.delete(attachmentRoutes.destroy(attachment).url, {
            preserveScroll: true,
        });
    }

    const attachments = card.attachments ?? [];
    const images = attachments.filter((a) => a.mime_type?.startsWith('image/'));
    const files = attachments.filter((a) => !a.mime_type?.startsWith('image/'));

    return (
        <div>
            <div className="mb-1.5 flex items-center justify-between">
                <p className="flex items-center gap-1 text-xs font-medium text-muted-foreground uppercase">
                    <Paperclip className="h-3 w-3" /> Attachments
                </p>
                <Button
                    size="sm"
                    variant="outline"
                    className="h-6 px-2 text-xs"
                    onClick={() => fileRef.current?.click()}
                    disabled={uploading}
                >
                    <Image className="mr-1 h-3 w-3" />
                    {pendingFile ? 'Replace' : 'Add'}
                </Button>
                <input
                    ref={fileRef}
                    type="file"
                    className="hidden"
                    accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt,video/*,application/zip,application/x-rar-compressed,.csv,.7z,.zip"
                    onChange={selectFile}
                />
            </div>

            {pendingFile && (
                <div className="mb-2 space-y-2 rounded-md border bg-muted/30 p-2">
                    <p className="text-xs font-medium text-muted-foreground uppercase">
                        Preview before saving
                    </p>

                    {pendingPreviewUrl ? (
                        <div className="overflow-hidden rounded-md border bg-background">
                            <img
                                src={pendingPreviewUrl}
                                alt={pendingFile.name}
                                className="max-h-56 w-full object-contain"
                            />
                        </div>
                    ) : (
                        <div className="rounded-md border bg-background px-2 py-1.5 text-xs">
                            <p className="truncate font-medium">
                                {pendingFile.name}
                            </p>
                            <p className="text-muted-foreground">
                                {(pendingFile.size / 1024).toFixed(1)} KB
                            </p>
                        </div>
                    )}

                    <div className="flex items-center justify-end gap-2">
                        <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={clearPending}
                            disabled={uploading}
                        >
                            Cancel
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            onClick={uploadPendingFile}
                            disabled={uploading}
                        >
                            {uploading ? 'Uploading…' : 'Save'}
                        </Button>
                    </div>
                </div>
            )}

            {images.length > 0 && (
                <div className="mb-2 grid grid-cols-3 gap-1.5">
                    {images.map((img) => (
                        <div
                            key={img.id}
                            className="group relative aspect-video overflow-hidden rounded-md border bg-muted"
                        >
                            <button
                                type="button"
                                className="h-full w-full"
                                onClick={() => setPreviewImage(img)}
                                title="Open image preview"
                            >
                                <img
                                    src={img.url ?? ''}
                                    alt={img.filename}
                                    className="h-full w-full object-cover"
                                />
                            </button>
                            <button
                                type="button"
                                onClick={(event) => {
                                    event.stopPropagation();
                                    remove(img);
                                }}
                                className="absolute top-1 right-1 hidden rounded-full bg-black/60 p-0.5 text-white group-hover:flex"
                            >
                                <X className="h-3 w-3" />
                            </button>
                        </div>
                    ))}
                </div>
            )}

            <Dialog
                open={previewImage !== null}
                onOpenChange={(open) => {
                    if (!open) {
                        setPreviewImage(null);
                    }
                }}
            >
                <DialogContent className="w-[95vw] max-w-5xl p-2 sm:p-4">
                    {previewImage && (
                        <div className="space-y-2">
                            <DialogHeader>
                                <DialogTitle className="truncate text-sm">
                                    {previewImage.filename}
                                </DialogTitle>
                            </DialogHeader>
                            <div className="max-h-[80vh] overflow-auto rounded-md border bg-muted/20 p-1">
                                <img
                                    src={previewImage.url ?? ''}
                                    alt={previewImage.filename}
                                    className="mx-auto h-auto max-h-[75vh] w-auto max-w-full object-contain"
                                />
                            </div>
                        </div>
                    )}
                </DialogContent>
            </Dialog>

            {files.length > 0 && (
                <div className="space-y-1">
                    {files.map((file) => (
                        <div
                            key={file.id}
                            className="flex items-center justify-between rounded-md border px-2 py-1.5 text-xs"
                        >
                            <a
                                href={file.url ?? '#'}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="truncate text-blue-600 hover:underline"
                            >
                                {file.filename}
                            </a>
                            <button
                                type="button"
                                onClick={() => remove(file)}
                                className="ml-2 shrink-0 text-muted-foreground hover:text-destructive"
                            >
                                <X className="h-3 w-3" />
                            </button>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

function MoveCardSection({
    card,
    lists,
    isMoving,
    onMoveToList,
}: Pick<Props, 'card' | 'lists' | 'isMoving' | 'onMoveToList'>) {
    if (lists.length < 2) {
        return null;
    }

    const currentIndex = lists.findIndex((list) => list.id === card.list_id);
    const visibleDestinations = lists.filter(
        (list) => list.id !== card.list_id,
    );

    if (visibleDestinations.length === 0) {
        return null;
    }

    const obviousDestination =
        currentIndex >= 0
            ? (lists[currentIndex + 1] ?? lists[currentIndex - 1] ?? null)
            : (visibleDestinations[0] ?? null);
    const secondaryDestinations = visibleDestinations.filter(
        (list) => list.id !== obviousDestination?.id,
    );

    return (
        <div className="rounded-xl border bg-muted/30 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex items-center gap-1 text-xs font-medium text-muted-foreground uppercase">
                    <ArrowRight className="h-3 w-3" /> Move to
                </p>
                {obviousDestination ? (
                    <Button
                        size="sm"
                        onClick={() => onMoveToList(obviousDestination)}
                        disabled={isMoving}
                    >
                        {isMoving
                            ? 'Moving…'
                            : `Move to ${obviousDestination.name}`}
                    </Button>
                ) : null}
            </div>

            {secondaryDestinations.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-2">
                    {secondaryDestinations.map((list) => (
                        <Button
                            key={list.id}
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => onMoveToList(list)}
                            disabled={isMoving}
                        >
                            {list.name}
                        </Button>
                    ))}
                </div>
            ) : null}
        </div>
    );
}

function TimeTrackingSection({ card, board }: { card: Card; board: Board }) {
    const form = useForm({
        hours: '',
        note: '',
    });

    const entries = (card.work_log_entries ?? []).filter(
        (entry) => (entry.duration_seconds ?? 0) > 0,
    );
    const totalTrackedSeconds =
        card.time_spent_seconds_total ??
        entries.reduce(
            (total, entry) => total + (entry.duration_seconds ?? 0),
            0,
        );

    function submit(e: React.FormEvent) {
        e.preventDefault();

        const hours = Number(form.data.hours);

        if (!Number.isFinite(hours) || hours <= 0) {
            form.setError('hours', 'Hours must be greater than 0.');

            return;
        }

        const durationSeconds = Math.round(hours * 3600);
        const note = form.data.note.trim();

        form.transform(() => ({
            body:
                note ||
                `Tracked ${hours}h on ${formatCardNumber(card.number)} ${card.title}`,
            duration_seconds: durationSeconds,
            card_id: card.id,
            board_id: card.board_id,
            project_id: board.project_id,
        }));

        form.post(workLog.store().url, {
            preserveScroll: true,
            onSuccess: () => {
                form.reset();
                form.clearErrors();
            },
        });
    }

    return (
        <div className="rounded-xl border bg-muted/30 p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
                <p className="flex items-center gap-1 text-xs font-medium text-muted-foreground uppercase">
                    <Clock3 className="h-3 w-3" /> Time Spent
                </p>
                <span className="text-sm font-semibold">
                    Total: {formatDuration(totalTrackedSeconds)}
                </span>
            </div>

            <form onSubmit={submit} className="space-y-2">
                <div className="flex flex-col gap-2 sm:flex-row">
                    <div className="sm:w-40">
                        <label
                            htmlFor={`card-time-hours-${card.id}`}
                            className="mb-1 block text-xs text-muted-foreground"
                        >
                            Hours
                        </label>
                        <input
                            id={`card-time-hours-${card.id}`}
                            type="number"
                            min={0}
                            step="0.25"
                            value={form.data.hours}
                            onChange={(event) =>
                                form.setData('hours', event.target.value)
                            }
                            placeholder="e.g. 4"
                            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                        />
                        {form.errors.hours ? (
                            <p className="mt-1 text-xs text-destructive">
                                {form.errors.hours}
                            </p>
                        ) : null}
                    </div>

                    <div className="flex-1">
                        <label
                            htmlFor={`card-time-note-${card.id}`}
                            className="mb-1 block text-xs text-muted-foreground"
                        >
                            Note (optional)
                        </label>
                        <input
                            id={`card-time-note-${card.id}`}
                            type="text"
                            value={form.data.note}
                            onChange={(event) =>
                                form.setData('note', event.target.value)
                            }
                            placeholder="What did you work on?"
                            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                        />
                    </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                    <p className="text-xs text-muted-foreground">
                        Add separate entries over time, totals are cumulative.
                    </p>
                    <Button
                        type="submit"
                        size="sm"
                        disabled={form.processing || !form.data.hours}
                    >
                        {form.processing ? 'Saving…' : 'Add time'}
                    </Button>
                </div>
            </form>

            {entries.length > 0 ? (
                <div className="mt-3 space-y-1.5 border-t pt-2">
                    {entries.slice(0, 5).map((entry) => (
                        <div
                            key={entry.id}
                            className="flex items-center justify-between gap-2 text-xs"
                        >
                            <div className="truncate text-muted-foreground">
                                {entry.user?.name ?? 'Someone'}
                                {' • '}
                                {entry.body}
                            </div>
                            <span className="shrink-0 font-medium">
                                {formatDuration(entry.duration_seconds ?? 0)}
                            </span>
                        </div>
                    ))}
                </div>
            ) : null}
        </div>
    );
}

export function CardModal({
    card,
    board,
    lists,
    mentionableMembers,
    assignableMembers,
    isMoving,
    onMoveToList,
    open,
    onClose,
}: Props) {
    const { auth } = usePage().props;
    const currentUserId = auth.user?.id;
    const isSuperAdmin = Boolean(auth.user?.is_super_admin);
    const effectiveMentionableMembers = useMentionableMembersForBoard(
        board,
        mentionableMembers.length > 0
            ? mentionableMembers
            : (board.mentionable_members ?? []),
        open,
    );
    const effectiveAssignableMembers = useMemo(
        () => assignableMembers ?? resolveAssignableMembers(board),
        [assignableMembers, board],
    );
    const [editingTitle, setEditingTitle] = useState(false);
    const [editingDesc, setEditingDesc] = useState(false);
    const [title, setTitle] = useState(card.title);
    const [description, setDescription] = useState(card.description ?? '');

    function saveTitle() {
        if (title !== card.title) {
            router.patch(
                cards.update(card).url,
                { title },
                { preserveScroll: true },
            );
        }

        setEditingTitle(false);
    }

    function saveDescription() {
        if (description !== (card.description ?? '')) {
            router.patch(
                cards.update(card).url,
                { description },
                { preserveScroll: true },
            );
        }

        setEditingDesc(false);
    }

    function archiveCard() {
        router.post(
            cards.archive(card).url,
            {},
            { preserveScroll: true, onSuccess: onClose },
        );
    }

    return (
        <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
            <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
                <DialogHeader>
                    {editingTitle ? (
                        <input
                            value={title}
                            onChange={(e) => setTitle(e.target.value)}
                            onBlur={saveTitle}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                    saveTitle();
                                }

                                if (e.key === 'Escape') {
                                    setTitle(card.title);
                                    setEditingTitle(false);
                                }
                            }}
                            className="w-full rounded border px-2 py-1 text-xl font-semibold"
                            autoFocus
                        />
                    ) : (
                        <DialogTitle
                            className="cursor-pointer text-xl hover:underline"
                            onClick={() => setEditingTitle(true)}
                        >
                            <span className="mr-2 font-normal text-muted-foreground">
                                {formatCardNumber(card.number)}
                            </span>
                            {card.title}
                        </DialogTitle>
                    )}

                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
                        {card.creator && (
                            <span>
                                Created by <strong>{card.creator.name}</strong>
                            </span>
                        )}
                        {card.created_at && (
                            <time
                                dateTime={card.created_at}
                                className="text-xs"
                                title={card.created_at}
                            >
                                {formatTimestamp(card.created_at)}
                            </time>
                        )}
                        {card.list && (
                            <span>
                                in <strong>{card.list.name}</strong>
                            </span>
                        )}
                    </div>

                    {(card.priority && card.priority !== 'none') || card.due_at ? (
                        <div className="mt-1.5 flex flex-wrap items-center gap-2">
                            {card.priority && card.priority !== 'none' && (
                                <span
                                    className={`rounded-full px-2 py-0.5 text-xs font-medium capitalize ${PRIORITY_COLORS[card.priority] ?? ''}`}
                                >
                                    {card.priority}
                                </span>
                            )}
                            {card.due_at && (
                                <span className="flex items-center gap-1 text-xs text-muted-foreground">
                                    <Calendar className="h-3 w-3" />
                                    {formatDate(card.due_at)}
                                </span>
                            )}
                        </div>
                    ) : null}
                </DialogHeader>

                <div className="mt-2 space-y-6">
                    <MoveCardSection
                        card={card}
                        lists={lists}
                        isMoving={isMoving}
                        onMoveToList={onMoveToList}
                    />

                    {/* Labels */}
                    <LabelPicker card={card} board={board} />

                    {/* Assignees */}
                    <AssigneePicker
                        card={card}
                        assignableMembers={effectiveAssignableMembers}
                        currentUserId={currentUserId}
                    />

                    {/* GitHub Issue */}
                    <GitHubIssueSection card={card} board={board} />

                    {/* Description */}
                    <div>
                        <p className="mb-1 text-xs font-medium text-muted-foreground uppercase">
                            Description
                        </p>
                        {editingDesc ? (
                            <div className="space-y-2">
                                <MentionTextField
                                    multiline
                                    members={effectiveMentionableMembers}
                                    value={description}
                                    onValueChange={setDescription}
                                    rows={5}
                                    placeholder="Add a description... use @ to mention"
                                    autoFocus
                                />
                                <div className="flex gap-2">
                                    <Button size="sm" onClick={saveDescription}>
                                        Save
                                    </Button>
                                    <Button
                                        size="sm"
                                        variant="ghost"
                                        onClick={() => {
                                            setDescription(
                                                card.description ?? '',
                                            );
                                            setEditingDesc(false);
                                        }}
                                    >
                                        Cancel
                                    </Button>
                                </div>
                            </div>
                        ) : (
                            <div
                                className="min-h-[3rem] cursor-pointer rounded-md p-2 text-sm hover:bg-muted"
                                onClick={() => setEditingDesc(true)}
                            >
                                {card.description ? (
                                    <p className="whitespace-pre-wrap">
                                        {card.description}
                                    </p>
                                ) : (
                                    <p className="text-muted-foreground italic">
                                        Add a description...
                                    </p>
                                )}
                            </div>
                        )}
                    </div>

                    <TimeTrackingSection card={card} board={board} />

                    {/* Checklists */}
                    {card.checklists && card.checklists.length > 0 && (
                        <div>
                            <p className="mb-2 flex items-center gap-1 text-xs font-medium text-muted-foreground uppercase">
                                <CheckSquare className="h-3 w-3" /> Checklists
                            </p>
                            {card.checklists.map((checklist) => (
                                <div key={checklist.id} className="mb-4">
                                    <p className="mb-1 font-medium">
                                        {checklist.title}
                                    </p>
                                    <ChecklistProgress
                                        items={checklist.items ?? []}
                                    />
                                    <div className="mt-2 space-y-1">
                                        {checklist.items?.map((item) => (
                                            <div
                                                key={item.id}
                                                className="flex items-center gap-2"
                                            >
                                                <input
                                                    type="checkbox"
                                                    checked={item.is_completed}
                                                    onChange={() => {
                                                        router.patch(
                                                            checklistItemRoutes.toggle(
                                                                item,
                                                            ).url,
                                                            {
                                                                is_completed:
                                                                    !item.is_completed,
                                                            },
                                                            {
                                                                preserveScroll: true,
                                                            },
                                                        );
                                                    }}
                                                    className="h-4 w-4 rounded"
                                                />
                                                <span
                                                    className={`text-sm ${item.is_completed ? 'text-muted-foreground line-through' : ''}`}
                                                >
                                                    {item.title}
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}

                    {/* Attachments */}
                    <AttachmentsSection card={card} />

                    {/* Comments */}
                    <div>
                        <p className="mb-2 flex items-center gap-1 text-xs font-medium text-muted-foreground uppercase">
                            <MessageSquare className="h-3 w-3" /> Comments
                        </p>
                        <CommentForm
                            cardId={card.id}
                            boardMembers={effectiveMentionableMembers}
                        />
                        <div className="mt-3 space-y-3">
                            {getTopLevelComments(card.comments).map((comment) => (
                                <CommentItem
                                    key={comment.id}
                                    comment={comment}
                                    cardId={card.id}
                                    allComments={card.comments}
                                    boardMembers={effectiveMentionableMembers}
                                    currentUserId={currentUserId}
                                    isSuperAdmin={isSuperAdmin}
                                />
                            ))}
                        </div>
                    </div>

                    {/* Actions */}
                    <div className="border-t pt-4">
                        <Button
                            variant="ghost"
                            size="sm"
                            onClick={archiveCard}
                            className="text-destructive hover:text-destructive"
                        >
                            <Trash2 className="mr-1 h-4 w-4" />
                            Archive card
                        </Button>
                    </div>
                </div>
            </DialogContent>
        </Dialog>
    );
}
