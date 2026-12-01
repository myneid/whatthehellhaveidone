<?php

use App\Models\ActivityLog;
use App\Models\Board;
use App\Models\BoardList;
use App\Models\BoardMember;
use App\Models\Card;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;

use function Pest\Laravel\actingAs;

uses(RefreshDatabase::class);

/**
 * @return array{0: Board, 1: Card}
 */
function createBoardWithCardForAssignment(User $owner): array
{
    $board = Board::create([
        'owner_id' => $owner->id,
        'name' => 'Roadmap',
        'slug' => 'roadmap-card-assignment',
        'visibility' => 'team',
    ]);

    $list = BoardList::create([
        'board_id' => $board->id,
        'name' => 'Backlog',
        'position' => 1,
    ]);

    $card = Card::create([
        'board_id' => $board->id,
        'list_id' => $list->id,
        'creator_id' => $owner->id,
        'title' => 'Assign me',
        'position' => 1,
    ]);

    return [$board, $card];
}

function assignmentLogCount(Card $card, string $eventType): int
{
    return ActivityLog::query()
        ->where('subject_type', $card->getMorphClass())
        ->where('subject_id', $card->id)
        ->where('event_type', $eventType)
        ->count();
}

it('lets a board member assign themselves to a card', function (): void {
    $owner = User::factory()->create();
    $member = User::factory()->create();

    [$board, $card] = createBoardWithCardForAssignment($owner);

    BoardMember::create([
        'board_id' => $board->id,
        'user_id' => $member->id,
        'role' => 'member',
    ]);

    actingAs($member)
        ->post(route('cards.assign', $card), ['user_id' => $member->id])
        ->assertRedirect()
        ->assertSessionHasNoErrors();

    expect($card->assignees()->pluck('users.id')->all())->toBe([$member->id])
        ->and($card->assignments()->first()?->assigned_by)->toBe($member->id)
        ->and(assignmentLogCount($card, 'user_assigned'))->toBe(1);
});

it('does not fail when a different user assigns someone who is already assigned', function (): void {
    $owner = User::factory()->create();
    $member = User::factory()->create();

    [$board, $card] = createBoardWithCardForAssignment($owner);

    BoardMember::create([
        'board_id' => $board->id,
        'user_id' => $member->id,
        'role' => 'member',
    ]);

    actingAs($member)
        ->post(route('cards.assign', $card), ['user_id' => $member->id])
        ->assertRedirect();

    actingAs($owner)
        ->post(route('cards.assign', $card), ['user_id' => $member->id])
        ->assertRedirect()
        ->assertSessionHasNoErrors();

    expect($card->assignments()->count())->toBe(1)
        ->and($card->assignments()->first()?->assigned_by)->toBe($member->id)
        ->and(assignmentLogCount($card, 'user_assigned'))->toBe(1);
});

it('rejects assigning a board viewer', function (): void {
    $owner = User::factory()->create();
    $viewer = User::factory()->create();

    [$board, $card] = createBoardWithCardForAssignment($owner);

    BoardMember::create([
        'board_id' => $board->id,
        'user_id' => $viewer->id,
        'role' => 'viewer',
    ]);

    actingAs($owner)
        ->post(route('cards.assign', $card), ['user_id' => $viewer->id])
        ->assertRedirect()
        ->assertSessionHasErrors('user_id');

    expect($card->assignments()->count())->toBe(0);
});

it('only logs an unassignment when the user was actually assigned', function (): void {
    $owner = User::factory()->create();

    [, $card] = createBoardWithCardForAssignment($owner);

    actingAs($owner)
        ->post(route('cards.assign', $card), ['user_id' => $owner->id])
        ->assertRedirect();

    actingAs($owner)
        ->delete(route('cards.unassign', ['card' => $card, 'user' => $owner]))
        ->assertRedirect();

    actingAs($owner)
        ->delete(route('cards.unassign', ['card' => $card, 'user' => $owner]))
        ->assertRedirect();

    expect($card->assignments()->count())->toBe(0)
        ->and(assignmentLogCount($card, 'user_unassigned'))->toBe(1);
});

it('does not fail when the api assigns a user who is already assigned by someone else', function (): void {
    $owner = User::factory()->create();
    $member = User::factory()->create();

    [$board, $card] = createBoardWithCardForAssignment($owner);

    BoardMember::create([
        'board_id' => $board->id,
        'user_id' => $member->id,
        'role' => 'member',
    ]);

    Sanctum::actingAs($member);

    $this->postJson(route('api.cards.assign', $card), ['user_id' => $member->id])
        ->assertSuccessful();

    Sanctum::actingAs($owner);

    $this->postJson(route('api.cards.assign', $card), ['user_id' => $member->id])
        ->assertSuccessful();

    expect($card->assignments()->count())->toBe(1)
        ->and(assignmentLogCount($card, 'user_assigned'))->toBe(1);
});
