class_name DayNightCycle
extends Node

## Manages the Trapped Knight Day/Night siege loop:
## - DAY_ROAM: inner barrier dissolves; Knight explores the 110x100m valley for loot, traps & secrets.
## - DUSK_WARNING: countdown warning + safe recall to Socket_Knight_Spawn if still outside.
## - NIGHT_SIEGE: Layer 3 (night_barrier) locks Knight inside citadel; horde attacks; Wraiths pry & hurl bricks.
## - DAWN_REST: horde cleared; Knight sleeps safely and wakes to collect fresh loot.
## - LIBERATION_ENDING: final wave cleared; both inner and outer rune barriers shatter permanently.

signal phase_changed(new_phase: Phase)
signal dusk_warning_tick(seconds_left: float)

enum Phase {
	DAY_ROAM,
	DUSK_WARNING,
	NIGHT_SIEGE,
	DAWN_REST,
	LIBERATION_ENDING,
}

const LAYER_NIGHT_BARRIER_BIT: int = 3 # 1-indexed Godot Layer 3 ("night_barrier")
const LAYER_DAY_BOUNDARY_BIT: int = 4  # 1-indexed Godot Layer 4 ("day_boundary")

@export var current_phase: Phase = Phase.NIGHT_SIEGE
@export var dusk_warning_duration: float = 12.0
@export var knight_body: CharacterBody3D
@export var inner_barrier_body: StaticBody3D
@export var outer_boundary_body: StaticBody3D

func set_phase(next_phase: Phase) -> void:
	if current_phase == next_phase:
		return
	current_phase = next_phase
	_apply_barrier_rules(next_phase)
	phase_changed.emit(next_phase)

func _apply_barrier_rules(phase: Phase) -> void:
	var lock_inner := phase == Phase.NIGHT_SIEGE
	var lock_outer := phase != Phase.LIBERATION_ENDING

	if inner_barrier_body:
		inner_barrier_body.set_collision_layer_value(LAYER_NIGHT_BARRIER_BIT, lock_inner)
		inner_barrier_body.visible = lock_inner

	if outer_boundary_body:
		outer_boundary_body.set_collision_layer_value(LAYER_DAY_BOUNDARY_BIT, lock_outer)
		outer_boundary_body.visible = lock_outer

	# Only the Knight collides with night_barrier; enemies, bricks, and wraiths pass freely.
	if knight_body:
		knight_body.set_collision_mask_value(LAYER_NIGHT_BARRIER_BIT, lock_inner)
		knight_body.set_collision_mask_value(LAYER_DAY_BOUNDARY_BIT, lock_outer)
