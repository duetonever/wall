class_name WraithController
extends Node3D

signal pry_impact_ready(lane: int)
signal throw_released(origin: Vector3, target: Vector3)
signal vortex_cast(world_pos: Vector3, radius: float, duration: float)

const MINION := preload("res://assets/characters/wraith_minion.glb")
const NECROMANCER := preload("res://assets/characters/wraith_necromancer.glb")
const SPECTRAL := preload("res://shaders/wraith_spectral.gdshader")
const DECK_Y := WallContract.GALLERY_Y
const PRY_Z := 7.05
const THROW_COOLDOWN := 0.65
const CAST_COOLDOWN := 12.0
const VORTEX_RADIUS := 5.8
const VORTEX_DURATION := 5.5
const CYAN := Color("38eaff")
const VIOLET := Color("b566ff")

enum Order { FOLLOW, SPRINT, PRY, THROW }

@export var knight_body: Node3D
var minion: Node3D
var necromancer: Node3D
var throw_cooldown := 0.0
var vortex_cooldown := 0.0

var _players: Dictionary[Node3D, AnimationPlayer] = {}
var _order := Order.FOLLOW
var _pry_lane := 0
var _pry_time := 0.0
var guard_lane := -1
var support_enabled := "--no-guard" not in OS.get_cmdline_user_args()
var pinned: EnemyAgent
var intercept_cd := 0.0
var intercepts := 0
var warning_lane := -1
var cluster_lane := -1
var cluster_size := 0
var cluster_mark: MeshInstance3D
var pin_mark: MeshInstance3D
var throw_lane := -1
var _throw_target: Vector3
var _throw_pending := false
var _cast_time := 0.0


func _ready() -> void:
	if not knight_body:
		knight_body = get_parent().find_child("KnightWarden", true, false) as Node3D
	cluster_mark = make_mark(VIOLET, 1.6)
	pin_mark = make_mark(CYAN, 0.95)
	minion = _summon(MINION, CYAN, 1.85)
	necromancer = _summon(NECROMANCER, VIOLET, -2.1)


func _summon(scene: PackedScene, color: Color, offset: float) -> Node3D:
	var actor := scene.instantiate() as Node3D
	add_child(actor)
	actor.global_position = _formation(offset)
	actor.rotation.y = PI
	var overlay := ShaderMaterial.new()
	overlay.shader = SPECTRAL
	overlay.set_shader_parameter("rim_color", color)
	overlay.set_shader_parameter("rim_intensity", 1.1)
	for child in actor.find_children("*", "MeshInstance3D", true, false):
		(child as MeshInstance3D).material_overlay = overlay
	_players[actor] = actor.find_children("*", "AnimationPlayer", true, false)[0] as AnimationPlayer
	_play(actor, &"Idle_Combat")
	return actor


func _play(actor: Node3D, clip: StringName) -> void:
	var player := _players[actor]
	if player.current_animation != clip or not player.is_playing():
		player.play(clip, 0.1)


func make_mark(tint: Color, radius: float) -> MeshInstance3D:
	var ring := MeshInstance3D.new()
	var torus := TorusMesh.new()
	torus.outer_radius = radius
	torus.inner_radius = radius - 0.10
	# A tactical marker must remain readable behind the parapet.
	var material := _glow(tint)
	material.no_depth_test = true
	material.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	material.render_priority = 4
	torus.material = material
	ring.mesh = torus
	ring.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(ring)
	ring.hide()
	return ring


func stand_by(lane: int = -1) -> void:
	guard_lane = lane
	_order = Order.FOLLOW
	_throw_pending = false
	_pry_time = 0.0
	if is_instance_valid(pinned):
		pinned.pin_time = 0.0
	pinned = null
	pin_mark.hide()


func assess(enemies: Array[EnemyAgent], delta: float) -> void:
	if not support_enabled:
		return
	intercept_cd = maxf(0.0, intercept_cd - delta)
	warning_lane = -1
	cluster_lane = -1
	cluster_size = 0
	cluster_mark.hide()
	pin_mark.hide()
	var lead := -INF
	var closest: EnemyAgent
	for e in enemies:
		if guard_lane >= 0 and e.lane != guard_lane:
			continue
		if e.position.z > lead:
			lead = e.position.z
			closest = e
		var count := 0
		var center := Vector3.ZERO
		for other in enemies:
			if other.lane == e.lane and absf(other.position.z - e.position.z) <= VORTEX_RADIUS:
				center += other.position
				count += 1
		if count >= 2 and count > cluster_size:
			cluster_size = count
			cluster_lane = e.lane
			cluster_mark.global_position = center / count + Vector3.UP * 0.12
			cluster_mark.show()
	if closest and lead >= EnemyAgent.GATE_Z - 14.0:
		warning_lane = closest.lane
	if _order == Order.FOLLOW and closest and intercept_cd <= 0.0 and lead >= EnemyAgent.GATE_Z - 2.5:
		pinned = closest
		pinned.pin_time = 1.25
		intercepts += 1
		intercept_cd = 5.0
		_sparks(pinned.position, false)
	if is_instance_valid(pinned) and pinned.pin_time > 0.0 and pinned.hp > 0.0:
		pin_mark.global_position = pinned.position + Vector3.UP * 0.1
		pin_mark.show()


func _formation(offset: float) -> Vector3:
	var anchor := Vector3(0.0, DECK_Y, 8.95)
	if is_instance_valid(knight_body):
		anchor = knight_body.global_position
	return Vector3(clampf(anchor.x + offset, -9.0, 9.0), DECK_Y, clampf(anchor.z - 1.1, PRY_Z, 11.0))


func _follow(actor: Node3D, offset: float, delta: float) -> void:
	var destination := _formation(offset)
	if guard_lane >= 0:
		destination = Vector3(WallContract.LANE_X[guard_lane] + offset * 0.52, DECK_Y, 7.9)
	if actor == minion and pin_mark.visible:
		destination = Vector3(pin_mark.position.x, DECK_Y, PRY_Z)
	var direction := destination - actor.global_position
	if direction.length_squared() > 0.04:
		var step := 1.0 - exp(-6.5 * delta)
		actor.global_position = actor.global_position.lerp(destination, step)
		actor.rotation.y = lerp_angle(actor.rotation.y, atan2(direction.x, direction.z), step * 1.5)
		_play(actor, &"Running_A")
	else:
		actor.rotation.y = lerp_angle(actor.rotation.y, PI, 1.0 - exp(-8.0 * delta))
		_play(actor, &"Idle_Combat")


func _face(actor: Node3D, target: Vector3) -> void:
	var direction := target - actor.global_position
	actor.rotation.y = atan2(direction.x, direction.z)


func pry_delay(lane: int) -> float:
	var point := Vector3(WallContract.LANE_X[lane], DECK_Y, PRY_Z)
	return minion.global_position.distance_to(point) / 11.5 + 0.4


func busy_seconds() -> float:
	match _order:
		Order.SPRINT:
			return pry_delay(_pry_lane)
		Order.PRY:
			return _pry_time
		Order.THROW:
			return throw_cooldown
	return 0.0


func command_pry_collapse(lane: int) -> bool:
	if not minion or _order != Order.FOLLOW or lane < 0 or lane >= WallContract.LANE_X.size():
		return false
	_pry_lane = lane
	_order = Order.SPRINT
	return true


func command_throw_brick(lane: int, target_pos: Vector3) -> bool:
	if not minion or _order != Order.FOLLOW or throw_cooldown > 0.0:
		return false
	if lane < 0 or lane >= WallContract.LANE_X.size():
		return false
	throw_lane = lane
	throw_cooldown = THROW_COOLDOWN
	_order = Order.THROW
	_throw_pending = true
	_throw_target = target_pos
	_face(minion, target_pos)
	_play(minion, &"Throw_Brick")
	return true


func command_cast_vortex(target_pos: Vector3) -> bool:
	if not necromancer or vortex_cooldown > 0.0:
		return false
	vortex_cooldown = CAST_COOLDOWN
	_cast_time = _players[necromancer].get_animation(&"Cast_Spell").length
	_face(necromancer, target_pos)
	_play(necromancer, &"Cast_Spell")
	_spawn_vortex(target_pos)
	vortex_cast.emit(target_pos, VORTEX_RADIUS, VORTEX_DURATION)
	return true


func _physics_process(delta: float) -> void:
	throw_cooldown = maxf(0.0, throw_cooldown - delta)
	vortex_cooldown = maxf(0.0, vortex_cooldown - delta)
	_cast_time = maxf(0.0, _cast_time - delta)
	if _cast_time == 0.0:
		_follow(necromancer, -2.1, delta)
	match _order:
		Order.FOLLOW:
			_follow(minion, 1.85, delta)
		Order.SPRINT:
			var destination := Vector3(WallContract.LANE_X[_pry_lane], DECK_Y, PRY_Z)
			_face(minion, destination)
			minion.global_position = minion.global_position.move_toward(destination, 11.5 * delta)
			_play(minion, &"Running_A")
			if minion.global_position.is_equal_approx(destination):
				minion.rotation.y = PI
				_play(minion, &"Pry")
				_pry_time = 0.40
				_order = Order.PRY
		Order.PRY:
			_pry_time -= delta
			if _pry_time <= 0.0:
				var contact := minion.global_position + Vector3(0.0, 0.78, -0.72)
				_sparks(contact, false)
				_order = Order.FOLLOW
				pry_impact_ready.emit(_pry_lane)
		Order.THROW:
			# Forward swing peaks near frame 8 of the 24 fps clip.
			if _throw_pending and throw_cooldown <= THROW_COOLDOWN - 0.32:
				_throw_pending = false
				var origin := minion.to_global(Vector3(0.25, 2.05, 0.45))
				throw_released.emit(origin, _throw_target)
			if throw_cooldown == 0.0:
				_order = Order.FOLLOW


func _spawn_vortex(pos: Vector3) -> void:
	var ring := MeshInstance3D.new()
	ring.name = "VortexRunes"
	ring.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	var strokes := ImmediateMesh.new()
	strokes.surface_begin(Mesh.PRIMITIVE_TRIANGLES, _glow(VIOLET))
	for radius: float in [VORTEX_RADIUS, VORTEX_RADIUS - 0.87]:
		for i in 96:
			var a := TAU * i / 96.0
			var b := TAU * (i + 1) / 96.0
			_stroke(strokes, Vector3(cos(a), 0, sin(a)) * radius,
					Vector3(cos(b), 0, sin(b)) * radius, 0.035)
	# Alternate diamond and fork glyphs between the two rotating bands.
	for i in 24:
		var radial := Vector3.RIGHT.rotated(Vector3.UP, TAU * i / 24.0)
		var tangent := radial.cross(Vector3.UP)
		var center := radial * (VORTEX_RADIUS - 0.435)
		var tip := center + radial * 0.32
		var base := center - radial * 0.32
		for sign_x: float in [-1.0, 1.0]:
			var corner := center + tangent * sign_x * 0.22
			_stroke(strokes, tip, corner, 0.028)
			_stroke(strokes, corner, base if i % 2 == 0 else corner - radial * 0.28, 0.028)
	strokes.surface_end()
	ring.mesh = strokes
	add_child(ring)
	ring.global_position = pos + Vector3.UP * 0.075
	var spin := ring.create_tween()
	spin.tween_property(ring, "rotation:y", PI, VORTEX_DURATION)
	spin.tween_callback(ring.queue_free)
	_sparks(pos, true)


func _stroke(mesh: ImmediateMesh, a: Vector3, b: Vector3, width: float) -> void:
	var side := (b - a).normalized().cross(Vector3.UP) * width
	for vertex: Vector3 in [a - side, a + side, b + side, a - side, b + side, b - side]:
		mesh.surface_add_vertex(vertex)


func _glow(color: Color) -> StandardMaterial3D:
	var mat := StandardMaterial3D.new()
	mat.cull_mode = BaseMaterial3D.CULL_DISABLED
	mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	mat.albedo_color = color
	mat.emission_enabled = true
	mat.emission = color
	mat.emission_energy_multiplier = 3.0
	return mat


func _sparks(pos: Vector3, vortex: bool) -> void:
	var fx := GPUParticles3D.new()
	fx.amount = 180 if vortex else 40
	fx.lifetime = 1.8 if vortex else 0.55
	fx.one_shot = not vortex
	fx.explosiveness = 0.0 if vortex else 0.95
	fx.visibility_aabb = AABB(Vector3(-7, -2, -7), Vector3(14, 10, 14))
	fx.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	var motion := ParticleProcessMaterial.new()
	motion.direction = Vector3.UP
	motion.spread = 12.0 if vortex else 75.0
	motion.initial_velocity_min = 1.2
	motion.initial_velocity_max = 3.8
	motion.scale_min = 0.45
	motion.scale_max = 1.4
	motion.gravity = Vector3.ZERO if vortex else Vector3.DOWN * 8.0
	if vortex:
		motion.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_RING
		motion.emission_ring_axis = Vector3.UP
		motion.emission_ring_radius = VORTEX_RADIUS
		motion.emission_ring_inner_radius = 1.5
		motion.emission_ring_height = 0.1
	fx.process_material = motion
	var spark := BoxMesh.new()
	spark.size = Vector3(0.045, 0.18, 0.045)
	spark.material = _glow(VIOLET if vortex else CYAN)
	fx.draw_pass_1 = spark
	add_child(fx)
	fx.global_position = pos
	fx.restart()
	fx.create_tween().tween_callback(fx.queue_free).set_delay(VORTEX_DURATION if vortex else 0.75)
