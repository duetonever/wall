class_name WallContract
extends RefCounted

## Phase R2 Realistic Tier-2 Front Parapet Battlement & Running Bond Contract.
## Destructible bays now sit at Tier 2 front parapet (Y = 3.77..5.93 m, Z = 5.80 m)
## directly in front of the Knight Warden's Tier 2 fighting deck (Y = 4.37 m),
## eliminating 32-deg camera occlusion and giving a dramatic 4.4 m gravity plunge!

const WALL_Z: float = 5.80
const FLOOR_Y: float = 3.77
const GALLERY_Y: float = 4.37
const LANE_X: Array[float] = [-6.3, 0.0, 6.3]
const BAY_WIDTH: float = 4.65
const BRICK_HEIGHT: float = 0.54
const WALL_DEPTH: float = 1.03
const OVERHANG_PROJECTION: float = 0.42
const PIER_WIDTH: float = 1.65
const DEFAULT_COLS: int = 6
const EXPANDED_COLS: int = 7
const DEFAULT_ROWS: int = 4

## Returns Running Bond slot descriptors for a single row inside a bay.
## Even rows have `cols` full-width modules; odd rows stagger by half a brick
## with half-width end-caps on both sides so there are ZERO vertical stack-bond seams.
static func row_slots(row: int, cols: int = DEFAULT_COLS) -> Array[Dictionary]:
	var count := maxi(2, cols)
	var full_w := BAY_WIDTH / float(count)
	var half_w := full_w * 0.5
	var out: Array[Dictionary] = []
	var x_cursor := -BAY_WIDTH * 0.5

	if row % 2 == 0:
		for c in range(count):
			out.append({
				"col": c,
				"is_half": false,
				"width": full_w,
				"local_x": x_cursor + full_w * 0.5,
			})
			x_cursor += full_w
	else:
		# Left half end-cap
		out.append({
			"col": 0,
			"is_half": true,
			"width": half_w,
			"local_x": x_cursor + half_w * 0.5,
		})
		x_cursor += half_w
		# Inner staggered full bricks
		for c in range(1, count):
			out.append({
				"col": c,
				"is_half": false,
				"width": full_w,
				"local_x": x_cursor + full_w * 0.5,
			})
			x_cursor += full_w
		# Right half end-cap
		out.append({
			"col": count,
			"is_half": true,
			"width": half_w,
			"local_x": x_cursor + half_w * 0.5,
		})
	return out

## World-space center and box extents for a single Running Bond module inside a Tier 2 WallBay.
static func running_bond_transform(
	lane: int,
	row: int,
	slot: Dictionary,
	is_overhang: bool = false,
	socket_origin: Vector3 = Vector3.INF
) -> Dictionary:
	var width: float = float(slot["width"])
	var local_x: float = float(slot["local_x"])
	var proj := OVERHANG_PROJECTION if is_overhang else 0.0
	var base := socket_origin if socket_origin != Vector3.INF else Vector3(LANE_X[lane], FLOOR_Y, WALL_Z)

	var center := base + Vector3(
		local_x,
		(float(row) + 0.5) * BRICK_HEIGHT,
		-proj * 0.5
	)
	var size := Vector3(width, BRICK_HEIGHT, WALL_DEPTH + proj)
	return {
		"center": center,
		"size": size,
	}

## Legacy grid helper preserved for compatibility.
static func brick_world_transform(
	lane: int,
	col: int,
	row: int,
	cols: int = DEFAULT_COLS,
	is_overhang: bool = false,
	socket_origin: Vector3 = Vector3.INF
) -> Dictionary:
	var count := maxi(1, cols)
	var width := BAY_WIDTH / float(count)
	var slot := {
		"col": col,
		"is_half": false,
		"width": width,
		"local_x": width * (float(col) + 0.5) - BAY_WIDTH * 0.5,
	}
	return running_bond_transform(lane, row, slot, is_overhang, socket_origin)
