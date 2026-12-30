class_name WallStructure
extends Node3D

## EnemyAgent registers itself in the scene tree. The combat director can route
## brick_impact_enemy to apply_damage and credit the correct source for each kill.
signal collapse_contact(batch: int, enemy_id: int)
signal lane_collapsed(lane: int, brick_count: int, origin: Vector3)
signal brick_impact_enemy(enemy: Node, damage: float, is_collapse: bool, impact_pos: Vector3, special_kind: String)
signal special_brick_detonated(kind: String, world_pos: Vector3)

const SOCKETS: Array[String] = ["Socket_WallBay_L", "Socket_WallBay_C", "Socket_WallBay_R"]
const MODELS: Dictionary[String, PackedScene] = {
	"plain_1": preload("res://assets/props/masonry_brick.glb"),
	"plain_2": preload("res://assets/props/masonry_brick_v2.glb"),
	"plain_3": preload("res://assets/props/masonry_brick_v3.glb"),
	"half": preload("res://assets/props/masonry_brick_half.glb"),
	"keystone": preload("res://assets/props/brick_keystone.glb"),
	"overhang": preload("res://assets/props/brick_overhang.glb"),
	"heavy": preload("res://assets/props/brick_heavy.glb"),
	"charge": preload("res://assets/props/brick_charge.glb"),
	"ice_rune": preload("res://assets/props/brick_ice_rune.glb"),
}
const DISTANT_MODELS := preload("res://assets/props/brick_distance.glb")
const DISTANCE_METRES := 14.0
const BRICK_LAYER := 1 << 4
const ENEMY_LAYER := 1 << 5
const DEBRIS_SECONDS := 7.0
const BLAST_RADIUS := 2.6

class Brick extends RigidBody3D:
	var kind: String
	var damage := 78.0
	var batch := 0
	var is_collapse := true
	var previous: Vector3
	var age := 0.0
	var hit_ids: Dictionary[int, bool] = {}
	var detonated := false


class Bay:
	var origin: Vector3
	var intact: Array[Brick] = []


@export var fortress: Node3D
var batch := 0
var _bays: Array[Bay] = []
var _active: Array[Brick] = []
var _distant: Dictionary[String, Mesh] = {}
var _stone: Dictionary[String, BaseMaterial3D] = {}
var _frame := Node3D.new()
var _highlighted := -1


func _ready() -> void:
	var library := DISTANT_MODELS.instantiate()
	for instance in library.find_children("*", "MeshInstance3D", true, false):
		_distant[str(instance.name)] = instance.mesh
	library.free()
	var root := fortress if fortress else get_parent()
	for lane in SOCKETS.size():
		var bay := Bay.new()
		var socket := root.find_child(SOCKETS[lane], true, false) as Node3D
		bay.origin = Vector3(WallContract.LANE_X[lane], WallContract.FLOOR_Y, WallContract.WALL_Z)
		if socket:
			bay.origin = socket.global_position
		_bays.append(bay)
	_build_frame()
	rebuild_all_free()


func intact_count(lane: int) -> int:
	if lane < 0 or lane >= _bays.size():
		return 0
	return _bays[lane].intact.size()


func total_intact_bricks() -> int:
	var count := 0
	for bay in _bays:
		count += bay.intact.size()
	return count


func can_collapse_lane(lane: int) -> bool:
	return intact_count(lane) > 0


func set_highlighted_lane(lane: int) -> void:
	_highlighted = lane
	_frame.visible = can_collapse_lane(lane)
	if _frame.visible:
		_frame.global_position = _bays[lane].origin


func hide_obstructions(camera: Vector3, focus: Vector3) -> void:
	# Remove only frozen modules in the sight line. Their collisions stay active.
	for bay in _bays:
		for brick in bay.intact:
			var p := brick.global_position
			brick.visible = p.distance_squared_to(Geometry3D.get_closest_point_to_segment(p, camera, focus)) > 1.4
	_frame.visible = can_collapse_lane(_highlighted) and camera.z > WallContract.WALL_Z


func _slot_kind(lane: int, row: int, slot: Dictionary) -> String:
	if slot["is_half"]:
		return "half"
	var col: int = slot["col"]
	if row == 3 and (col == 3 or (lane == 1 and col in [2, 4])):
		return "overhang"
	if row == 2 and col in [2, 3]:
		return "keystone"
	if row == 1:
		if lane == 1 and col == 3:
			return "charge"
		if lane != 1 and col in [2, 4]:
			if col + lane == 4:
				return "ice_rune"
			return "plain_%d" % ((lane + col + row) % 3 + 1)
	if row == 0 and col in [0, 5]:
		return "heavy"
	return "plain_%d" % ((lane * 7 + row * 3 + col * 5) % 3 + 1)


func _make_brick(kind: String, size: Vector3, center: Vector3, flip: bool) -> Brick:
	var brick := Brick.new()
	brick.kind = kind
	brick.freeze = true
	brick.continuous_cd = true
	brick.mass = 0.9 if kind == "half" else 1.8
	match kind:
		"heavy", "overhang":
			brick.mass = 3.2
			brick.damage = 115.0
		"charge":
			brick.damage = 135.0
		"ice_rune":
			brick.damage = 85.0
	brick.collision_layer = BRICK_LAYER
	brick.collision_mask = 1 | BRICK_LAYER | ENEMY_LAYER
	var box := BoxShape3D.new()
	box.size = size * 0.965
	var shape := CollisionShape3D.new()
	shape.shape = box
	brick.add_child(shape)
	var model := MODELS[kind].instantiate() as Node3D
	var native_width := 0.3875 if kind == "half" else 0.775
	var native_depth := 1.45 if kind == "overhang" else 1.03
	model.scale = size / Vector3(native_width, 0.54, native_depth)
	if flip and kind.begins_with("plain_"):
		model.rotation.y = PI
	_add_distance_mesh(model, kind)
	brick.add_child(model)
	add_child(brick)
	brick.global_position = center
	return brick


func _add_distance_mesh(model: Node3D, kind: String) -> void:
	# Godot visibility ranges are evaluated per viewport. Keep collision and
	# movement on the original body. Both meshes are siblings in model space.
	var near := model.find_children("*", "MeshInstance3D", true, false)[0] as MeshInstance3D
	var far := MeshInstance3D.new()
	far.name = "DistantStone"
	far.mesh = _distant[kind]
	far.transform = near.transform
	if not _stone.has(kind):
		var surface := near.mesh.surface_get_material(0).duplicate() as BaseMaterial3D
		surface.albedo_color *= Color(0.90, 0.915, 0.94)
		_stone[kind] = surface
	near.set_surface_override_material(0, _stone[kind])
	# Bind by role instead of relying on glTF surface ordering.
	for i in far.mesh.get_surface_count():
		var glow := far.mesh.surface_get_material(i).resource_name.ends_with("_Glow")
		far.set_surface_override_material(i, near.get_active_material(1 if glow else 0))
	near.visibility_range_end = DISTANCE_METRES
	far.visibility_range_begin = DISTANCE_METRES
	model.add_child(far)


func rebuild_lane(lane: int, available_reserve: int) -> int:
	if lane < 0 or lane >= _bays.size() or available_reserve <= 0:
		return 0
	# Throws pop the last slot. Partial repairs can always resume in row order.
	var bay := _bays[lane]
	var index := 0
	var restored := 0
	for row in WallContract.DEFAULT_ROWS:
		for slot in WallContract.row_slots(row):
			index += 1
			if index <= bay.intact.size() or restored >= available_reserve * 4:
				continue
			var kind := _slot_kind(lane, row, slot)
			var placement := WallContract.running_bond_transform(lane, row, slot, kind == "overhang", bay.origin)
			var col: int = slot["col"]
			var flip := (col + row + lane) % 2 == 1
			var brick := _make_brick(kind, placement["size"], placement["center"], flip)
			brick.name = "Parapet_L%d_R%d_C%d_%s" % [lane, row, col, kind]
			bay.intact.append(brick)
			restored += 1
	set_highlighted_lane(_highlighted)
	return ceili(restored / 4.0)


func rebuild_all_free() -> void:
	for brick in _active:
		if is_instance_valid(brick):
			brick.queue_free()
	_active.clear()
	for lane in _bays.size():
		rebuild_lane(lane, WallContract.DEFAULT_ROWS * (WallContract.DEFAULT_COLS + 1))


func restore_counts(counts: Array[int]) -> void:
	rebuild_all_free()
	for lane in counts.size():
		while intact_count(lane) > counts[lane]:
			_bays[lane].intact.pop_back().queue_free()
	set_highlighted_lane(_highlighted)


func trigger_outer_collapse(lane: int) -> int:
	if not can_collapse_lane(lane):
		return 0
	var bay := _bays[lane]
	var count := bay.intact.size()
	batch += 1
	for brick in bay.intact:
		brick.batch = batch
		var offset := brick.global_position - bay.origin
		var launch := Vector3(offset.x * 0.34, -0.65, -3.9 - offset.y * 1.55)
		_activate(brick, launch, Vector3(-4.5, offset.x * 1.5, randf_range(-2.5, 2.5)))
	bay.intact.clear()
	set_highlighted_lane(_highlighted)
	var burst := bay.origin + Vector3(0.0, 1.1, -0.7)
	_particles(burst, true)
	_particles(burst, false)
	lane_collapsed.emit(lane, count, bay.origin)
	return count


func hurl_single_brick(origin: Vector3, target_pos: Vector3, lane: int) -> RigidBody3D:
	if not can_collapse_lane(lane):
		return null
	# The thrown projectile retains the original 56 damage and trajectory.
	# Special masonry only triggers on collapse. Take the cost at release.
	if not "--free-throw" in OS.get_cmdline_user_args():
		var spent: Brick = _bays[lane].intact.pop_back()
		spent.hide()
		spent.queue_free()
		set_highlighted_lane(_highlighted)
	var size := Vector3(WallContract.BAY_WIDTH / WallContract.DEFAULT_COLS,
			WallContract.BRICK_HEIGHT, WallContract.WALL_DEPTH)
	var brick := _make_brick("plain_1", size, origin, false)
	brick.damage = 56.0
	brick.is_collapse = false
	brick.linear_damp_mode = RigidBody3D.DAMP_MODE_REPLACE
	brick.linear_damp = 0.0
	# Choose an apex above the parapet, then solve the two halves of the arc.
	var gravity := float(ProjectSettings.get_setting("physics/3d/default_gravity"))
	var displacement := target_pos - origin
	var rise := maxf(0.0, displacement.y) + 3.4 + displacement.length() * 0.035
	var up_speed := sqrt(2.0 * gravity * rise)
	var flight := up_speed / gravity + sqrt(2.0 * (rise - displacement.y) / gravity)
	var velocity := displacement / flight
	velocity.y = up_speed
	_activate(brick, velocity, Vector3(-9.0, 3.0, 4.0))
	return brick


func _activate(brick: Brick, velocity: Vector3, spin: Vector3) -> void:
	brick.show()
	brick.previous = brick.global_position
	brick.freeze = false
	brick.apply_central_impulse(velocity * brick.mass)
	brick.angular_velocity = spin
	_active.append(brick)


func _physics_process(delta: float) -> void:
	if _active.is_empty():
		return
	var enemies := get_tree().get_nodes_in_group(EnemyAgent.GROUP)
	for index in range(_active.size() - 1, -1, -1):
		var brick := _active[index]
		if not is_instance_valid(brick):
			_active.remove_at(index)
			continue
		brick.age += delta
		if brick.age >= DEBRIS_SECONDS:
			brick.queue_free()
			_active.remove_at(index)
			continue
		var pos := brick.global_position
		# Check the segment even on the frame Jolt stops the body on contact.
		var travel := pos - brick.previous
		var fast := travel.length_squared() > delta * delta * 1.5 * 1.5
		if fast and minf(pos.y, brick.previous.y) <= 3.6 and travel.y <= 0.0:
			_sweep(brick, enemies, pos)
		if not brick.detonated and brick.kind in ["charge", "ice_rune"] and pos.y <= 0.72:
			_detonate(brick, enemies, pos)
		brick.previous = pos


func _sweep(brick: Brick, enemies: Array[Node], pos: Vector3) -> void:
	for node in enemies:
		var enemy := node as EnemyAgent
		if not is_instance_valid(enemy) or enemy.hp <= 0.0 or brick.hit_ids.has(enemy.get_instance_id()):
			continue
		var feet := enemy.global_position
		var radius := enemy.hit_radius + 0.52
		if absf(feet.x - pos.x) > radius + absf(pos.x - brick.previous.x):
			continue
		var bottom := feet + Vector3.UP * enemy.hit_radius
		var top := feet + Vector3.UP * (enemy.hit_height - enemy.hit_radius)
		var points := Geometry3D.get_closest_points_between_segments(brick.previous, pos, bottom, top)
		if points[0].distance_squared_to(points[1]) <= radius * radius:
			_hit(brick, enemy, points[0])
			if not brick.detonated and brick.kind in ["charge", "ice_rune"]:
				_detonate(brick, enemies, points[0])


func _hit(brick: Brick, enemy: EnemyAgent, pos: Vector3) -> void:
	brick.hit_ids[enemy.get_instance_id()] = true
	if brick.is_collapse:
		collapse_contact.emit(brick.batch, enemy.get_instance_id())
	if brick.kind == "ice_rune":
		enemy.apply_slow(3.0)
	var special := "" if brick.kind.begins_with("plain_") or brick.kind == "half" else brick.kind
	brick_impact_enemy.emit(enemy, brick.damage, brick.is_collapse, pos, special)


func _detonate(brick: Brick, enemies: Array[Node], pos: Vector3) -> void:
	brick.detonated = true
	var color := Color("65edff") if brick.kind == "ice_rune" else Color("ff832d")
	_particles(pos, false, color)
	special_brick_detonated.emit(brick.kind, pos)
	for node in enemies:
		var enemy := node as EnemyAgent
		if not is_instance_valid(enemy) or enemy.hp <= 0.0 or brick.hit_ids.has(enemy.get_instance_id()):
			continue
		var center := enemy.global_position + Vector3.UP * enemy.hit_height * 0.5
		if center.distance_squared_to(pos) <= BLAST_RADIUS * BLAST_RADIUS:
			_hit(brick, enemy, pos)


func _build_frame() -> void:
	_frame.name = "BayTarget"
	_frame.hide()
	add_child(_frame)
	var cyan := _glow(Color("32e9ff"))
	var gold := _glow(Color("ffbf42"))
	var width := WallContract.BAY_WIDTH
	var height := WallContract.DEFAULT_ROWS * WallContract.BRICK_HEIGHT
	var front := WallContract.WALL_DEPTH * 0.5 + 0.045
	# Outline both faces so the target reads from the deck and from the valley.
	for side in [-1.0, 1.0]:
		var z: float = side * front
		for edge in [-1.0, 1.0]:
			var x: float = edge * width * 0.5
			var y: float = (edge + 1.0) * height * 0.5
			_rail(Vector3(x, height * 0.5, z), Vector3(0.045, height, 0.045), cyan)
			_rail(Vector3(0.0, y, z), Vector3(width, 0.045, 0.045), cyan)
			if side > 0.0:
				_rail(Vector3(x, height, 0), Vector3(0.065, 0.065, front * 2.0), gold)
		var beacon := _rail(Vector3(0, 2.5 * WallContract.BRICK_HEIGHT, z),
				Vector3(0.32, 0.32, 0.07), gold)
		beacon.rotation.z = PI * 0.25


func _glow(color: Color) -> StandardMaterial3D:
	var mat := StandardMaterial3D.new()
	mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	mat.albedo_color = color
	mat.emission_enabled = true
	mat.emission = color
	mat.emission_energy_multiplier = 2.2
	return mat


func _rail(pos: Vector3, size: Vector3, mat: Material) -> MeshInstance3D:
	var rail := MeshInstance3D.new()
	var box := BoxMesh.new()
	box.size = size
	box.material = mat
	rail.mesh = box
	rail.position = pos
	rail.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	_frame.add_child(rail)
	return rail


func _particles(pos: Vector3, dust: bool, tint: Color = Color.TRANSPARENT) -> void:
	var burst := GPUParticles3D.new()
	burst.amount = 56 if dust else 88
	burst.lifetime = 1.6 if dust else 1.25
	burst.one_shot = true
	burst.explosiveness = 0.9
	burst.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	burst.visibility_aabb = AABB(Vector3(-9, -10, -13), Vector3(18, 19, 22))
	var motion := ParticleProcessMaterial.new()
	motion.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_BOX
	motion.emission_box_extents = Vector3(2.2, 0.9, 0.5)
	motion.direction = Vector3(0.0, 0.1, -1.0)
	motion.spread = 42.0
	motion.initial_velocity_min = 2.5
	motion.initial_velocity_max = 5.8 if dust else 9.0
	motion.gravity = Vector3.DOWN * (2.0 if dust else 13.0)
	motion.scale_min = 0.55
	motion.scale_max = 1.65
	burst.process_material = motion
	if dust:
		var puff := QuadMesh.new()
		puff.size = Vector2(2.3, 2.3)
		var mat := StandardMaterial3D.new()
		mat.billboard_mode = BaseMaterial3D.BILLBOARD_PARTICLES
		mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
		mat.vertex_color_use_as_albedo = true
		var texture := GradientTexture2D.new()
		texture.fill = GradientTexture2D.FILL_RADIAL
		texture.fill_from = Vector2(0.5, 0.5)
		texture.fill_to = Vector2(1.0, 0.5)
		texture.gradient = Gradient.new()
		texture.gradient.colors = PackedColorArray([Color(0.75, 0.69, 0.59, 0.38), Color.TRANSPARENT])
		mat.albedo_texture = texture
		puff.material = mat
		burst.draw_pass_1 = puff
		var fade := GradientTexture1D.new()
		fade.gradient = Gradient.new()
		fade.gradient.colors = PackedColorArray([Color.WHITE, Color.TRANSPARENT])
		motion.color_ramp = fade
	else:
		var chip := BoxMesh.new()
		chip.size = Vector3(0.13, 0.08, 0.11)
		var stone := StandardMaterial3D.new()
		stone.albedo_color = Color("757474")
		chip.material = stone
		if tint != Color.TRANSPARENT:
			motion.emission_box_extents = Vector3.ONE * 0.2
			motion.direction = Vector3.UP
			motion.spread = 82.0
			chip.material = _glow(tint)
		burst.draw_pass_1 = chip
	add_child(burst)
	burst.global_position = pos
	burst.restart()
	burst.create_tween().tween_callback(burst.queue_free).set_delay(2.2)
