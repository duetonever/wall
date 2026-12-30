extends Node3D

## 《拆东墙 · 砖雨围城》 — R5 campaign, Forward+ / Jolt
const SiegeHUD := preload("res://scripts/world/siege_hud.gd")
const Phase := DayNightCycle.Phase
const SPAWN := Vector3(0.0, 4.40, 8.95)
const GATE_MAX := 500.0
const FOOT_Z := -3.5
const NIGHT_NAMES: Array[String] = ["第一夜 · 先锋围城", "第二夜 · 联军攻城", "第三夜 · 铁冠王决战"]
# Each column is a lane. Stagger ranks, keeping every pending unit in the HUD count.
const VANGUARD: Array[String] = [
	"skull_runner", "shield_guard", "skull_runner",
	"shield_guard", "ram", "shield_guard",
	"skull_runner", "skull_runner", "skull_runner",
]
const COMBINED: Array[String] = [
	"shield_guard", "mantlet", "shield_guard",
	"sapper", "skull_runner", "ram",
	"mantlet", "ram", "sapper",
	"skull_runner", "shield_guard", "skull_runner", "sapper",
]
const ESCORT: Array[String] = [
	"mantlet", "shield_guard", "ram",
	"sapper", "skull_runner", "sapper",
	"shield_guard", "mantlet", "shield_guard",
	"skull_runner", "shield_guard", "skull_runner",
]

const SCENE_CASTLE := preload("res://assets/world/citadel_fortress.glb")
const SCENE_VALLEY := preload("res://assets/world/siege_valley.glb")
const SCENE_HORIZON := preload("res://assets/world/horizon_mountains.glb")

const SCENE_KNIGHT := preload("res://assets/characters/knight_warden.glb")
const SCENE_CHEST := preload("res://assets/props/loot_chest.glb")
const SCENE_CACHE := preload("res://assets/props/brick_cache.glb")
const SCENE_CALTROPS := preload("res://assets/props/caltrops.glb")
const SCENE_BARREL := preload("res://assets/props/oil_barrel.glb")
const SCENE_RUNE := preload("res://assets/props/rune_trap.glb")
const SCENE_RACK := preload("res://assets/props/castle_rack.glb")
const SCENE_BED_SANCTUM := preload("res://assets/props/castle_bed_sanctum.glb")
const SCENE_BALLISTA := preload("res://assets/props/castle_ballista_turret.glb")
const SCENE_CAULDRON := preload("res://assets/props/castle_oil_cauldron.glb")
const SCENE_LORE_SHRINE := preload("res://assets/props/easter_lore_shrine.glb")
const SCENE_SUMMON_BRAZIER := preload("res://assets/props/wraith_summon_brazier.glb")

const SHADER_BARRIER := preload("res://shaders/rune_barrier.gdshader")
const SHADER_MASONRY := preload("res://shaders/medieval_masonry_pbr.gdshader")
const SHADER_TERRAIN := preload("res://shaders/siege_valley_terrain.gdshader")
const SHADER_STREAM := preload("res://shaders/valley_stream.gdshader")

const HDRI_DAY := "res://assets/third_party/polyhaven/hdri/day_mountain_drakensberg_solitary_mountain_puresky_2k.hdr"
const HDRI_DUSK := "res://assets/third_party/polyhaven/hdri/dusk_storm_approaching_storm_2k.hdr"
const HDRI_NIGHT := "res://assets/third_party/polyhaven/hdri/night_moon_kloppenheim_02_puresky_2k.hdr"

const PATH_FIR := "res://assets/third_party/polyhaven/models/fir_sapling/fir_sapling_1k.gltf"
const PATH_BOULDER := "res://assets/third_party/polyhaven/models/boulder_01/boulder_01_1k.gltf"

const PATH_CLIFF_2 := "res://assets/third_party/polyhaven/models/coastal_cliff_02/coastal_cliff_02_1k.gltf"

const PATH_FERN := "res://assets/third_party/polyhaven/models/fern_02/fern_02_1k.gltf"
const PATH_GRASS := "res://assets/third_party/polyhaven/models/grass_medium_01/grass_medium_01_1k.gltf"
const PATH_PH_LANTERN := "res://assets/third_party/polyhaven/models/Lantern_01/Lantern_01_1k.gltf"

var castle_root: Node3D
var valley_root: Node3D
var horizon_root: Node3D
var nature_root: Node3D
var fx_root: Node3D
var knight_body: CharacterBody3D
var knight_visual: Node3D
var play_cam: Camera3D
var qa_cam: Camera3D
var sun_light: DirectionalLight3D
var world_env: WorldEnvironment
var pano_sky_mat: PanoramaSkyMaterial
var barrier_body: StaticBody3D
var barrier_mat: ShaderMaterial
var day_night: DayNightCycle
var sockets: Dictionary[String, Node3D] = {}
var hdri_cache: Dictionary[int, Texture2D] = {}
var brazier_lights: Array[OmniLight3D] = []
var lighting_mode := 0
var outer_boundary_body: StaticBody3D
var foley_audio := FoleyAudio.new()
var wall_structure := WallStructure.new()
var wraith_controller: WraithController
var hud := SiegeHUD.new()
var knight_player: AnimationPlayer
var camera_anchor := SPAWN
var camera_distance := 7.6
var zoom_far := false
var trauma := 0.0
var hit_stop := false
var dash_time := 0.0
var dash_cooldown := 0.0
var dash_direction := Vector3.FORWARD
var pose_time := 0.0
var aimed_lane := 1
var observing := false
var hold_lane := false
var buffered := "--buffer" in OS.get_cmdline_user_args()
var command_time := 0.0
var command_clip: Animation
var command_tracks: Dictionary[int, int] = {}
var rig: Skeleton3D
var mouse_aim := false
var mouse_pos := Vector2.ZERO

var night := 0
var phase_time := 0.0
var gate_hp := GATE_MAX
var reserve_bricks := 28
var trap_charges := 2
var damage_total := 0.0
var damage_by_bricks := 0.0
var defeated := false
var pending: Array[String] = []
var next_rank := 0.0
var rank_index := 0
var enemies: Array[EnemyAgent] = []
var iron_king: EnemyAgent
var king_defeated := false
var shield_shattered := false
var vortex_center := Vector3.ZERO
var vortex_radius := 0.0
var vortex_time := 0.0
var impact_cd := 0.0
var supplied := false
var previews: Array[MeshInstance3D] = []
var reports: Dictionary = {}
var night_hits := 0
var previous_result := ""
var checkpoint_bricks := 0
var checkpoint_guard := -1
var checkpoint_wall: Array[int] = []
var checkpoint_damage := 0.0
var checkpoint_masonry := 0.0
var checkpoint_traps: Array[Node3D] = []

enum Prop { BED, SHRINE, BALLISTA, CAULDRON, CHEST, CACHE, CALTROPS, BARREL, RUNE }
const PROMPTS: Array[String] = [
	"安眠迎战下一夜", "阅读古骑士铭文", "发射穿甲弩炮", "倾泻沸油", "搜刮战利品箱",
	"搬运储备砖", "铺设铁蒺藜", "部署火油桶陷阱", "布下禁锢符文",
]
var props: Dictionary[Node3D, int] = {}
var armed: Array[Node3D] = []
var bleeding: Dictionary[EnemyAgent, float] = {}
var stunned: Dictionary[EnemyAgent, float] = {}
var shrine_read := false
var ballista_cd := 0.0
var oil_cd := 0.0
var qa_mode := false
var qa_errors: Array[String] = []
var qa_frames := 0
var qa_usec := 0

func _ready() -> void:
	qa_mode = "--qa-capture" in OS.get_cmdline_user_args()
	if qa_mode:
		seed(52026)
	_setup_environment()
	_spawn_world()
	_apply_realistic_world_shaders()
	_setup_barriers()
	add_child(foley_audio)
	wall_structure.fortress = castle_root
	add_child(wall_structure)
	wall_structure.collapse_contact.connect(_record_contact)
	wall_structure.lane_collapsed.connect(_on_collapse)
	wall_structure.brick_impact_enemy.connect(_on_brick_hit)
	_spawn_knight()
	_summon_wraiths()
	_spawn_castle_and_valley_props()
	add_child(hud)
	hud.visible = not qa_mode
	day_night = DayNightCycle.new()
	day_night.knight_body = knight_body
	day_night.inner_barrier_body = barrier_body
	day_night.outer_boundary_body = outer_boundary_body
	day_night.dusk_warning_duration = 4.5
	day_night.phase_changed.connect(_on_phase)
	add_child(day_night)
	day_night.set_phase(Phase.DAY_ROAM)
	_set_lane(1)
	_follow_camera(0.0, true)
	if qa_mode:
		_run_qa_capture.call_deferred()
	else:
		_deferred_scatter_nature.call_deferred()

func _load_tex(path: String) -> Texture2D:
	if ResourceLoader.exists(path):
		return load(path) as Texture2D
	return null

func _setup_environment() -> void:
	sun_light = DirectionalLight3D.new()
	sun_light.name = "SunMoonLight"
	sun_light.shadow_enabled = true
	sun_light.directional_shadow_mode = DirectionalLight3D.SHADOW_PARALLEL_4_SPLITS
	sun_light.directional_shadow_max_distance = 140.0
	sun_light.shadow_bias = 0.03
	sun_light.shadow_normal_bias = 1.4
	sun_light.shadow_blur = 1.25
	add_child(sun_light)

	pano_sky_mat = PanoramaSkyMaterial.new()
	pano_sky_mat.filter = true
	for k_path in [[0, HDRI_DAY], [1, HDRI_DUSK], [2, HDRI_NIGHT]]:
		var tex := _load_tex(k_path[1])
		if tex:
			hdri_cache[k_path[0]] = tex

	var sky := Sky.new()
	sky.sky_material = pano_sky_mat
	sky.radiance_size = Sky.RADIANCE_SIZE_256

	var env := Environment.new()
	env.background_mode = Environment.BG_SKY
	env.sky = sky
	env.ambient_light_source = Environment.AMBIENT_SOURCE_SKY
	env.reflected_light_source = Environment.REFLECTION_SOURCE_SKY
	env.tonemap_mode = Environment.TONE_MAPPER_ACES
	env.tonemap_exposure = 0.98
	env.tonemap_white = 6.0
	env.glow_enabled = true
	env.glow_intensity = 0.42
	env.glow_bloom = 0.14
	env.glow_hdr_threshold = 1.15
	env.ssao_enabled = true
	env.ssao_radius = 1.1
	env.ssao_intensity = 1.55
	env.ssil_enabled = true
	env.ssil_radius = 4.5
	env.ssil_intensity = 0.85
	env.volumetric_fog_enabled = true
	env.volumetric_fog_density = 0.0028
	env.volumetric_fog_anisotropy = 0.55
	env.fog_enabled = true
	env.fog_mode = Environment.FOG_MODE_DEPTH
	env.fog_depth_begin = 55.0
	env.fog_depth_end = 240.0
	env.fog_density = 0.65

	world_env = WorldEnvironment.new()
	world_env.name = "WorldEnvironment"
	world_env.environment = env
	add_child(world_env)

	qa_cam = Camera3D.new()
	qa_cam.name = "QACamera"
	qa_cam.fov = 46.0
	qa_cam.far = 450.0
	add_child(qa_cam)

	fx_root = Node3D.new()
	fx_root.name = "CollapseVFX"
	add_child(fx_root)

func _spawn_world() -> void:
	castle_root = SCENE_CASTLE.instantiate()
	castle_root.name = "CitadelFortress"
	add_child(castle_root)
	_index_scene(castle_root)

	valley_root = SCENE_VALLEY.instantiate()
	valley_root.name = "SiegeValley"
	add_child(valley_root)
	_index_scene(valley_root)

	horizon_root = SCENE_HORIZON.instantiate()
	horizon_root.name = "HorizonMountains"
	add_child(horizon_root)
	for mi in horizon_root.find_children("*", "MeshInstance3D", true, false):
		var mesh_inst := mi as MeshInstance3D
		if mesh_inst:
			mesh_inst.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF

	for key in sockets:
		if str(key).begins_with("Socket_Brazier_"):
			var pt := OmniLight3D.new()
			pt.light_color = Color(1.0, 0.54, 0.18)
			pt.light_energy = 0.55
			pt.omni_range = 12.0
			pt.omni_attenuation = 1.4
			pt.shadow_enabled = false
			pt.position = sockets[key].global_position + Vector3(0.0, 0.45, 0.0)
			add_child(pt)
			brazier_lights.append(pt)

func _index_scene(node: Node) -> void:
	if node is StaticBody3D:
		node.collision_layer = 1
		node.collision_mask = 0
	if node is Node3D and str(node.name).begins_with("Socket_"):
		sockets[str(node.name)] = node
	for child in node.get_children():
		_index_scene(child)

func _make_masonry_shader_mat(tex_dir: String, tex_prefix: String, tint: Color, moss_amt: float, triplanar: bool) -> ShaderMaterial:
	var mat := ShaderMaterial.new()
	mat.shader = SHADER_MASONRY
	var base := "res://assets/third_party/polyhaven/textures/%s/%s" % [tex_dir, tex_prefix]
	var alb := _load_tex(base + "_basecolor.jpg")
	var nrm := _load_tex(base + "_normal.jpg")
	var orm := _load_tex(base + "_orm.jpg")
	var moss_alb := _load_tex("res://assets/third_party/ambientcg/textures/Moss002/Moss002_2K-JPG_Color.jpg")
	var moss_nrm := _load_tex("res://assets/third_party/ambientcg/textures/Moss002/Moss002_2K-JPG_NormalGL.jpg")
	if not moss_alb:
		moss_alb = _load_tex("res://assets/third_party/polyhaven/textures/mossy_brick/mossy_brick_basecolor.jpg")
		moss_nrm = _load_tex("res://assets/third_party/polyhaven/textures/mossy_brick/mossy_brick_normal.jpg")
	# Don't replace embedded GLB maps with empty shader samplers on a fresh checkout.
	if not (alb and nrm and orm and moss_alb and moss_nrm):
		return null
	if alb: mat.set_shader_parameter("albedo_tex", alb)
	if nrm: mat.set_shader_parameter("normal_tex", nrm)
	if orm: mat.set_shader_parameter("orm_tex", orm)
	if moss_alb: mat.set_shader_parameter("moss_albedo_tex", moss_alb)
	if moss_nrm: mat.set_shader_parameter("moss_normal_tex", moss_nrm)
	mat.set_shader_parameter("tint_color", Vector3(tint.r, tint.g, tint.b))
	mat.set_shader_parameter("moss_amount", moss_amt)
	mat.set_shader_parameter("use_world_triplanar", triplanar)
	mat.set_shader_parameter("triplanar_scale", 0.28)
	mat.set_shader_parameter("normal_scale", 1.15)
	return mat

func _make_terrain_shader_mat() -> ShaderMaterial:
	var mat := ShaderMaterial.new()
	mat.shader = SHADER_TERRAIN
	var sets := [
		["grass", "res://assets/third_party/polyhaven/textures/forest_ground_04/forest_ground_04"],
		["mud", "res://assets/third_party/polyhaven/textures/brown_mud_rocks_01/brown_mud_rocks_01"],
		["cliff", "res://assets/third_party/polyhaven/textures/cliff_side/cliff_side"],
	]
	for pair in sets:
		var k: String = pair[0]
		var p: String = pair[1]
		var a := _load_tex(p + "_basecolor.jpg")
		var n := _load_tex(p + "_normal.jpg")
		var o := _load_tex(p + "_orm.jpg")
		if not (a and n and o):
			return null
		if a: mat.set_shader_parameter(k + "_albedo", a)
		if n: mat.set_shader_parameter(k + "_normal", n)
		if o: mat.set_shader_parameter(k + "_orm", o)
	return mat

func _apply_realistic_world_shaders() -> void:
	# 1. Fortress masonry weathering shader (cold-grey photogrammetry + moss + base dampness)
	var mat_block := _make_masonry_shader_mat("castle_brick_01", "castle_brick_01", Color(0.84, 0.87, 0.92), 0.24, true)
	var mat_trim := _make_masonry_shader_mat("castle_wall_slates", "castle_wall_slates", Color(0.86, 0.88, 0.91), 0.16, true)
	var mat_worn := _make_masonry_shader_mat("rustic_stone_wall_02", "rustic_stone_wall_02", Color(0.80, 0.83, 0.88), 0.34, true)
	# The Blender assembly isolates upward deck, stair and courtyard faces.
	# Their metric UVs keep the paving tangent basis aligned with the imported normal.
	var mat_paving := _make_masonry_shader_mat("cobblestone_02", "cobblestone_02", Color(0.68, 0.79, 0.92), 0.105, false)
	if mat_paving:
		# A two-metre repeat made the cobbles read as fine gravel at gameplay scale.
		mat_paving.set_shader_parameter("uv_scale", 0.44)
	var mat_terrain := _make_terrain_shader_mat()
	var mat_stream := ShaderMaterial.new()
	mat_stream.shader = SHADER_STREAM

	for root in [castle_root, valley_root]:
		for child in root.find_children("*", "MeshInstance3D", true, false):
			var mi := child as MeshInstance3D
			if not mi or not mi.mesh:
				continue
			var nlow := str(mi.name).to_lower()
			if nlow.contains("stream") or nlow.contains("brook") or nlow.contains("water"):
				mi.material_override = mat_stream
				continue
			for s in range(mi.mesh.get_surface_count()):
				var smat := mi.mesh.surface_get_material(s)
				var mname := smat.resource_name.to_lower() if smat else ""
				if mname == "setts":
					mi.set_surface_override_material(s, mat_paving)
				elif mname.contains("stone_block"):
					mi.set_surface_override_material(s, mat_block)
				elif mname.contains("stone_trim"):
					mi.set_surface_override_material(s, mat_trim)
				elif mname.contains("stone_worn"):
					mi.set_surface_override_material(s, mat_worn)
				elif root == valley_root and (mname.contains("grass") or mname.contains("dirt_road") or mname.contains("cliff_rock")):
					mi.set_surface_override_material(s, mat_terrain)
				elif mname.contains("cyan") or mname.contains("water"):
					if nlow.contains("basin") or nlow.contains("ford"):
						mi.set_surface_override_material(s, mat_stream)

func _deferred_scatter_nature() -> void:
	await get_tree().physics_frame
	await get_tree().physics_frame
	_scatter_photogrammetry_nature()

func _raycast_ground(x: float, z: float) -> Dictionary:
	var space := get_world_3d().direct_space_state
	var q := PhysicsRayQueryParameters3D.create(Vector3(x, 38.0, z), Vector3(x, -12.0, z), 1)
	return space.intersect_ray(q)

func _is_clear_for_nature(x: float, z: float) -> bool:
	# Keep castle footprint, central siege road, west bridge & shrine clear
	if absf(x) < 15.8 and z > -1.5 and z < 28.5:
		return false
	if absf(x) < 11.2 and z <= 6.0 and z > -64.0:
		return false
	if x > -34.0 and x < -16.0 and z > -24.5 and z < -13.5:
		return false
	if Vector2(x - 30.0, z + 5.0).length() < 6.5:
		return false
	if Vector2(x - 25.0, z + 29.0).length() < 10.5:
		return false
	return true

func _scatter_photogrammetry_nature() -> void:
	if is_instance_valid(nature_root):
		nature_root.queue_free()
	nature_root = Node3D.new()
	nature_root.name = "PhotogrammetryNature"
	add_child(nature_root)

	var sc_fir := load(PATH_FIR) as PackedScene if ResourceLoader.exists(PATH_FIR) else null
	var sc_boulder := load(PATH_BOULDER) as PackedScene if ResourceLoader.exists(PATH_BOULDER) else null
	var sc_cliff2 := load(PATH_CLIFF_2) as PackedScene if ResourceLoader.exists(PATH_CLIFF_2) else null
	var sc_fern := load(PATH_FERN) as PackedScene if ResourceLoader.exists(PATH_FERN) else null
	var sc_grass := load(PATH_GRASS) as PackedScene if ResourceLoader.exists(PATH_GRASS) else null

	var rng := RandomNumberGenerator.new()
	rng.seed = 20261229

	var spawned_trees := 0
	var spawned_rocks := 0
	var spawned_foliage := 0

	# 1. Real scanned conifer groves flanking both sides of the siege valley
	# (fir_sapling native height = 1.30m -> scale 3.4..6.0 gives 4.4..7.8m realistic conifers!)
	if sc_fir:
		var tree_spots: Array[Vector2] = [
			Vector2(-19.5, -6.5), Vector2(-24.0, -3.0), Vector2(-28.5, -7.5), Vector2(-34.0, -4.0),
			Vector2(-22.0, -28.5), Vector2(-29.0, -32.0), Vector2(-36.5, -28.0), Vector2(-17.5, -35.0),
			Vector2(-25.0, -42.0), Vector2(-33.0, -44.0), Vector2(-18.5, 13.5), Vector2(-26.0, 16.0),
			Vector2(18.5, -8.0), Vector2(23.5, -13.0), Vector2(28.5, -16.5), Vector2(36.0, -11.0),
			Vector2(17.5, -21.0), Vector2(36.5, -22.5), Vector2(38.0, -36.0), Vector2(22.0, -41.0),
			Vector2(16.0, -45.0), Vector2(31.0, -45.0), Vector2(21.5, 6.0), Vector2(26.5, 14.0),
			Vector2(-15.5, -14.5), Vector2(-14.0, -27.5), Vector2(14.5, -16.0), Vector2(14.5, -34.0),
			Vector2(-38.0, -17.0), Vector2(39.0, -2.0), Vector2(-21.0, -50.0), Vector2(25.0, -51.0),
		]
		for pt in tree_spots:
			if not _is_clear_for_nature(pt.x, pt.y):
				continue
			var hit := _raycast_ground(pt.x, pt.y)
			if hit.is_empty():
				continue
			var nrm: Vector3 = hit["normal"]
			if nrm.y < 0.72:
				continue
			var inst: Node3D = sc_fir.instantiate()
			var s := rng.randf_range(3.4, 5.9)
			inst.position = (hit["position"] as Vector3) - Vector3(0.0, 0.14, 0.0)
			inst.rotation = Vector3(rng.randf_range(-0.04, 0.04), rng.randf_range(0.0, TAU), rng.randf_range(-0.04, 0.04))
			inst.scale = Vector3(s, s * rng.randf_range(0.92, 1.18), s)
			nature_root.add_child(inst)
			spawned_trees += 1

	# 2. Photogrammetry cliffs tucked ONLY along far outer canyon rims
	# (coastal_cliff_02 native size = 41m x 10m x 8.6m -> use scale 0.65..0.85 far from castle!)
	if sc_cliff2:
		var cliff_placements := [
			[Vector2(-52.0, -24.0), PI * 0.52, 0.78],
			[Vector2(52.0, -24.0), -PI * 0.48, 0.78],
			[Vector2(-34.0, -64.0), 0.18, 0.72],
			[Vector2(34.0, -64.0), -0.18, 0.72],
		]
		for entry in cliff_placements:
			var pt: Vector2 = entry[0]
			var yaw: float = entry[1]
			var sc_f: float = entry[2]
			var hit := _raycast_ground(pt.x, pt.y)
			var base_y: float = (hit["position"] as Vector3).y if not hit.is_empty() else 1.5
			var inst: Node3D = sc_cliff2.instantiate()
			inst.position = Vector3(pt.x, base_y - 0.8, pt.y)
			inst.rotation.y = yaw
			inst.scale = Vector3(sc_f, sc_f * 1.15, sc_f)
			nature_root.add_child(inst)
			spawned_rocks += 1

	# 3. Photogrammetry boulders (boulder_01 native size = 1.27 x 1.00 x 1.83 m — exact human-scale rocks!)
	if sc_boulder:
		var rock_spots: Array[Vector2] = [
			Vector2(-15.5, -5.0), Vector2(15.2, -5.5), Vector2(-13.8, -19.0), Vector2(13.8, -11.5),
			Vector2(-20.5, -13.0), Vector2(-31.0, -24.5), Vector2(19.5, -18.5), Vector2(25.5, -9.5),
			Vector2(-14.2, -31.5), Vector2(14.0, -26.0), Vector2(-24.5, -36.0), Vector2(28.0, -38.0),
			Vector2(-18.0, 3.0), Vector2(18.5, 2.5), Vector2(-29.0, -14.0), Vector2(21.0, -3.5),
		]
		for pt in rock_spots:
			if not _is_clear_for_nature(pt.x, pt.y):
				continue
			var hit := _raycast_ground(pt.x, pt.y)
			if hit.is_empty():
				continue
			var inst: Node3D = sc_boulder.instantiate()
			var s := rng.randf_range(0.85, 1.85)
			inst.position = (hit["position"] as Vector3) - Vector3(0.0, 0.18, 0.0)
			inst.rotation = Vector3(rng.randf_range(-0.14, 0.14), rng.randf_range(0.0, TAU), rng.randf_range(-0.14, 0.14))
			inst.scale = Vector3(s, s * rng.randf_range(0.72, 1.15), s)
			nature_root.add_child(inst)
			spawned_rocks += 1

	# 4. Scanned ferns (0.99x0.43m) & grass clumps (0.32x0.34m) lining the siege road verges & boulders
	var plant_scenes: Array[PackedScene] = []
	if sc_fern: plant_scenes.append(sc_fern)
	if sc_grass: plant_scenes.append(sc_grass)
	if not plant_scenes.is_empty():
		for _i in range(60):
			var side := -1.0 if rng.randf() < 0.5 else 1.0
			var x := side * rng.randf_range(10.8, 34.0)
			var z := rng.randf_range(-44.0, 12.0)
			if not _is_clear_for_nature(x, z):
				continue
			var hit := _raycast_ground(x, z)
			if hit.is_empty() or (hit["normal"] as Vector3).y < 0.78:
				continue
			var use_fern := sc_fern != null and (rng.randf() < 0.45 or sc_grass == null)
			var sc: PackedScene = sc_fern if use_fern else sc_grass
			var inst: Node3D = sc.instantiate()
			var s := rng.randf_range(1.1, 1.75) if use_fern else rng.randf_range(1.8, 3.0)
			inst.position = (hit["position"] as Vector3) - Vector3(0.0, 0.04, 0.0)
			inst.rotation.y = rng.randf_range(0.0, TAU)
			inst.scale = Vector3(s, s, s)
			nature_root.add_child(inst)
			spawned_foliage += 1

	# 4. Photogrammetry iron lanterns accenting the Tier-2 gallery (skip modern steel Barrel_01!)
	if ResourceLoader.exists(PATH_PH_LANTERN):
		var sc_l := load(PATH_PH_LANTERN) as PackedScene
		for pos in [Vector3(-1.3, 4.37, 8.8), Vector3(1.3, 4.37, 8.8), Vector3(-4.5, 4.37, 9.6), Vector3(4.5, 4.37, 9.6)]:
			var l: Node3D = sc_l.instantiate()
			l.position = pos
			l.scale = Vector3(1.25, 1.25, 1.25)
			nature_root.add_child(l)

	print("[R3 NATURE] Scattered scanned photogrammetry: trees=%d, rocks/cliffs=%d, ferns/grass=%d" % [spawned_trees, spawned_rocks, spawned_foliage])

func _setup_barriers() -> void:
	barrier_mat = ShaderMaterial.new()
	barrier_mat.shader = SHADER_BARRIER
	barrier_body = _build_ring("NightBarrier", barrier_mat, 7.0)
	var outer := ShaderMaterial.new()
	outer.shader = SHADER_BARRIER
	outer.set_shader_parameter("primary_color", Color("f6c963"))
	outer.set_shader_parameter("barrier_opacity", 0.24)
	outer_boundary_body = _build_ring("DayBoundary", outer, 11.0)

func _build_ring(prefix: String, material: ShaderMaterial, height: float) -> StaticBody3D:
	var body := StaticBody3D.new()
	body.name = prefix
	body.collision_layer = 0
	body.collision_mask = 0
	add_child(body)
	# Both sets of monoliths are numbered clockwise, with different ground elevations.
	var points: Array[Vector3] = []
	for i in range(1, sockets.size() + 1):
		var key := "Socket_%s_%02d" % [prefix, i]
		if not sockets.has(key):
			break
		points.append(sockets[key].global_position)
		if key == "Socket_DayBoundary_08":
			# The direct 08–09 chord cuts through the courtyard. Clear the rear exit.
			points.append(Vector3(18, 0, 29.5))
			points.append(Vector3(-18, 0, 29.5))

	for i in points.size():
		var a := points[i]
		var b := points[(i + 1) % points.size()]
		var span := Vector2(b.x - a.x, b.z - a.z).length()
		var yaw := atan2(b.x - a.x, b.z - a.z)
		var mid := (a + b) * 0.5
		var quad := MeshInstance3D.new()
		var plane := QuadMesh.new()
		plane.size = Vector2(span, height)
		quad.mesh = plane
		quad.material_override = material
		quad.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		quad.position = mid + Vector3.UP * (height * 0.5 - 0.3)
		quad.rotation.y = yaw + PI * 0.5
		body.add_child(quad)
		# Extend below dipped terrain and above the side walks to prevent bypassing a seal.
		var col := CollisionShape3D.new()
		var box := BoxShape3D.new()
		box.size = Vector3(0.35, 22.0, span + 0.2)
		col.shape = box
		col.position = Vector3(mid.x, 7.0, mid.z)
		col.rotation.y = yaw
		body.add_child(col)
	return body

func _shatter_ring(body: StaticBody3D, tint: Color) -> void:
	for child in body.get_children():
		var face := child as MeshInstance3D
		if face:
			var size := (face.mesh as QuadMesh).size
			_burst(face.global_position, tint, Vector3(size.x * 0.5, size.y * 0.5, 0.1), face.rotation.y)

func _burst(pos: Vector3, tint: Color, extent: Vector3 = Vector3.ONE, yaw: float = 0.0) -> void:
	var fx := GPUParticles3D.new()
	fx.one_shot = true
	fx.explosiveness = 0.95
	fx.amount = 120
	fx.lifetime = 1.5
	fx.visibility_aabb = AABB(-extent - Vector3.ONE * 12.0, extent * 2.0 + Vector3.ONE * 24.0)
	var motion := ParticleProcessMaterial.new()
	motion.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_BOX
	motion.emission_box_extents = extent
	motion.direction = Vector3.UP
	motion.initial_velocity_min = 1.5
	motion.initial_velocity_max = 6.0
	motion.spread = 82.0
	motion.angular_velocity_max = 360.0
	motion.scale_min = 0.4
	motion.scale_max = 1.4
	fx.process_material = motion
	var shard := BoxMesh.new()
	shard.size = Vector3(0.08, 0.24, 0.05)
	var mat := StandardMaterial3D.new()
	mat.albedo_color = tint
	mat.emission_enabled = true
	mat.emission = tint
	mat.emission_energy_multiplier = 3.0
	shard.material = mat
	fx.draw_pass_1 = shard
	fx_root.add_child(fx)
	fx.global_position = pos
	fx.rotation.y = yaw
	fx.restart()
	fx.finished.connect(fx.queue_free)

func _spawn_collapse_vfx(bay_origin: Vector3) -> void:
	# Rubble chip shower + billowing mortar dust cloud on Tier-2 4.4m collapse!
	var dust := GPUParticles3D.new()
	dust.position = bay_origin + Vector3(0.0, 1.0, -0.8)
	dust.amount = 64
	dust.lifetime = 1.6
	dust.one_shot = true
	dust.explosiveness = 0.85
	var dpm := ParticleProcessMaterial.new()
	dpm.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_BOX
	dpm.emission_box_extents = Vector3(2.3, 0.9, 0.6)
	dpm.direction = Vector3(0.0, -0.25, -1.0)
	dpm.spread = 42.0
	dpm.initial_velocity_min = 2.5
	dpm.initial_velocity_max = 6.2
	dpm.gravity = Vector3(0.0, -2.2, 0.0)
	dpm.scale_min = 0.7
	dpm.scale_max = 1.85
	dpm.color = Color(0.68, 0.66, 0.62, 0.45)
	dust.process_material = dpm
	var dmesh := QuadMesh.new()
	dmesh.size = Vector2(2.1, 2.1)
	var dshader := Shader.new()
	dshader.code = """
shader_type spatial;
render_mode blend_mix, depth_draw_never, cull_disabled, unshaded;
float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float n2(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
void vertex(){
	MODELVIEW_MATRIX = VIEW_MATRIX * mat4(INV_VIEW_MATRIX[0], INV_VIEW_MATRIX[1], INV_VIEW_MATRIX[2], MODEL_MATRIX[3]);
	MODELVIEW_MATRIX = MODELVIEW_MATRIX * mat4(vec4(length(MODEL_MATRIX[0].xyz),0,0,0),vec4(0,length(MODEL_MATRIX[1].xyz),0,0),vec4(0,0,length(MODEL_MATRIX[2].xyz),0),vec4(0,0,0,1));
}
void fragment(){
	vec2 d = UV - vec2(0.5);
	float r = length(d) * 2.0;
	float puff = n2(UV * 5.0) * 0.65 + n2(UV * 11.0) * 0.35;
	float alpha = smoothstep(0.95, 0.12, r + (puff - 0.5) * 0.42) * 0.34;
	ALBEDO = mix(vec3(0.52, 0.50, 0.47), vec3(0.76, 0.72, 0.66), puff);
	ALPHA = alpha;
}
"""
	var dmat := ShaderMaterial.new()
	dmat.shader = dshader
	dmesh.material = dmat
	dust.draw_pass_1 = dmesh
	fx_root.add_child(dust)
	dust.emitting = true
	dust.finished.connect(dust.queue_free)

	var chips := GPUParticles3D.new()
	chips.position = bay_origin + Vector3(0.0, 1.1, -0.7)
	chips.amount = 96
	chips.lifetime = 1.4
	chips.one_shot = true
	chips.explosiveness = 0.92
	var cpm := ParticleProcessMaterial.new()
	cpm.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_BOX
	cpm.emission_box_extents = Vector3(2.2, 0.95, 0.5)
	cpm.direction = Vector3(0.0, 0.15, -1.0)
	cpm.spread = 38.0
	cpm.initial_velocity_min = 4.0
	cpm.initial_velocity_max = 9.5
	cpm.gravity = Vector3(0.0, -14.0, 0.0)
	cpm.angular_velocity_min = -10.0
	cpm.angular_velocity_max = 10.0
	cpm.scale_min = 0.07
	cpm.scale_max = 0.22
	chips.process_material = cpm
	var cmesh := BoxMesh.new()
	cmesh.size = Vector3(1.0, 0.65, 0.85)
	var cmat := StandardMaterial3D.new()
	cmat.albedo_color = Color(0.42, 0.44, 0.48)
	cmat.roughness = 0.90
	cmesh.material = cmat
	chips.draw_pass_1 = cmesh
	fx_root.add_child(chips)
	chips.emitting = true
	chips.finished.connect(chips.queue_free)

func _spawn_knight() -> void:
	knight_body = CharacterBody3D.new()
	knight_body.name = "KnightWarden"
	knight_body.collision_layer = 1 << 1
	knight_body.collision_mask = 1 | (1 << 2) | (1 << 3)
	knight_body.position = SPAWN
	add_child(knight_body)

	var cap_col := CollisionShape3D.new()
	var cap := CapsuleShape3D.new()
	cap.radius = 0.42
	cap.height = 1.75
	cap_col.shape = cap
	cap_col.position = Vector3(0.0, 0.88, 0.0)
	knight_body.add_child(cap_col)

	knight_visual = SCENE_KNIGHT.instantiate()
	knight_visual.rotation.y = PI
	knight_body.add_child(knight_visual)
	knight_body.floor_snap_length = 0.5
	knight_body.floor_max_angle = deg_to_rad(48.0)
	# Keep the Warden behind the parapet, including an opened bay. Debris passes through.
	var lip := StaticBody3D.new()
	lip.collision_layer = 2
	lip.collision_mask = 0
	var shape := CollisionShape3D.new()
	var box := BoxShape3D.new()
	box.size = Vector3(19.0, 2.0, 0.12)
	shape.shape = box
	lip.add_child(shape)
	lip.position = Vector3(0, 5.3, 6.35)
	add_child(lip)
	knight_body.set_collision_mask_value(2, true)
	for child in knight_visual.find_children("*", "AnimationPlayer", true, false):
		knight_player = child as AnimationPlayer
		break
	# Mix only command rotations over the locomotion pose. Keep the gait clock running.
	rig = knight_visual.find_children("*", "Skeleton3D", true, false)[0]
	command_clip = knight_player.get_animation(&"Command_Mark")
	for i in command_clip.get_track_count():
		if command_clip.track_get_type(i) == Animation.TYPE_ROTATION_3D:
			var bone := command_clip.track_get_path(i).get_concatenated_subnames()
			if bone.begins_with("UpperArm") or bone.begins_with("LowerArm") or bone.begins_with("Shoulder") or bone.begins_with("Hand") or bone in ["Spine", "Chest", "Neck", "Head"]:
				command_tracks[i] = rig.find_bone(bone)
	for gait in [&"Walk", &"Running_A", &"Idle"]:
		knight_player.get_animation(gait).loop_mode = Animation.LOOP_LINEAR
	knight_player.mixer_applied.connect(_blend_command)
	_play_knight(&"Idle")
	play_cam = Camera3D.new()
	play_cam.fov = 56.0
	play_cam.far = 450.0
	play_cam.rotation_degrees.x = -32.0
	add_child(play_cam)
	play_cam.make_current()

func _summon_wraiths() -> void:
	if is_instance_valid(wraith_controller):
		wraith_controller.process_mode = Node.PROCESS_MODE_DISABLED
		wraith_controller.queue_free()
	wraith_controller = WraithController.new()
	wraith_controller.knight_body = knight_body
	add_child(wraith_controller)
	wraith_controller.pry_impact_ready.connect(_on_pry)
	wraith_controller.throw_released.connect(_on_throw)
	wraith_controller.vortex_cast.connect(_on_vortex)

func _blend_command() -> void:
	if command_time <= 0.0:
		return
	var t := command_clip.length - command_time
	var weight := clampf(minf(t / 0.08, command_time / 0.12), 0.0, 1.0)
	for track in command_tracks:
		var bone := command_tracks[track]
		var pose := rig.get_bone_pose_rotation(bone)
		rig.set_bone_pose_rotation(bone, pose.slerp(command_clip.rotation_track_interpolate(track, t), weight))

func _play_knight(clip: StringName, one_shot: bool = false) -> void:
	if not knight_player or not knight_player.has_animation(clip):
		return
	if clip == &"Command_Mark":
		if dash_time <= 0.0:
			command_time = command_clip.length
		return
	if one_shot:
		command_time = 0.0
		pose_time = knight_player.get_animation(clip).length
	elif pose_time > 0.0 or (knight_player.current_animation == clip and knight_player.is_playing()):
		return
	knight_player.play(clip, 0.09)

func _move_knight(delta: float) -> void:
	command_time = maxf(0.0, command_time - delta)
	pose_time = maxf(0.0, pose_time - delta)
	dash_time = maxf(0.0, dash_time - delta)
	dash_cooldown = maxf(0.0, dash_cooldown - delta)
	var stick := Input.get_vector("move_left", "move_right", "move_forward", "move_back")
	var direction := Vector3(stick.x, 0, stick.y).rotated(Vector3.UP, play_cam.rotation.y)
	var sprint := Input.is_action_pressed("dodge_sprint")
	if Input.is_action_just_pressed("dodge_sprint") and dash_cooldown == 0.0 and knight_body.is_on_floor():
		dash_direction = direction.normalized() if stick.length() > 0.1 else knight_visual.basis.z
		dash_time = 0.19
		dash_cooldown = 0.85
		_play_knight(&"Dodge", true)
	var speed := 8.5 if sprint else 5.2
	if dash_time > 0.0:
		direction = dash_direction
		speed = 14.5
	var planar := Vector3(knight_body.velocity.x, 0, knight_body.velocity.z)
	if direction.length_squared() > 0.01:
		var target := atan2(direction.x, direction.z)
		knight_visual.rotation.y = rotate_toward(knight_visual.rotation.y, target, delta * TAU * 3.0)
		# Pivot before advancing backwards. Dashes always get their full impulse.
		if dash_time <= 0.0 and knight_visual.basis.z.dot(direction) < -0.01:
			planar = Vector3.ZERO
			speed = 0.0
	if buffered and dash_time <= 0.0:
		var ramp := 0.08 if stick.length() > 0.1 else 0.06
		planar = planar.move_toward(direction * speed, delta * speed / ramp)
	else:
		planar = direction * speed
	knight_body.velocity.x = planar.x
	knight_body.velocity.z = planar.z
	knight_body.velocity.y = 0.0 if knight_body.is_on_floor() else knight_body.velocity.y - 18.0 * delta
	knight_body.move_and_slide()
	if knight_body.get_position_delta().slide(Vector3.UP).length_squared() > 0.00001:
		_play_knight(&"Running_A" if sprint else &"Walk")
		if absf(direction.x) > 0.05 and not hold_lane:
			mouse_aim = false
	else:
		_play_knight(&"Idle")
	if knight_body.position.y < -6.0:
		_recall()

func _recall() -> void:
	knight_body.position = SPAWN
	knight_body.velocity = Vector3.ZERO
	knight_visual.rotation.y = PI
	dash_time = 0.0
	pose_time = 0.0
	command_time = 0.0
	_end_orbit()
	play_cam.rotation_degrees = Vector3(-32, 0, 0)
	hold_lane = false
	mouse_aim = false
	_set_lane(1)
	_follow_camera(0.0, true)

func _follow_camera(delta: float, snap: bool = false) -> void:
	var spring := 1.0 if snap else 1.0 - exp(-12.0 * delta)
	camera_anchor = camera_anchor.lerp(knight_body.global_position, spring)
	camera_distance = lerpf(camera_distance, 10.5 if zoom_far else 7.6, spring)
	var pivot := camera_anchor + Vector3.UP * 1.55
	var desired := pivot + Vector3.UP * 1.2 + play_cam.basis.z * camera_distance
	# The belfry roof has no collision. Clip foreground scenery too, without
	# pushing the camera into the knight or changing the projection while aiming.
	var near_plane := 0.1
	if absf(camera_anchor.x) < 13.0 and camera_anchor.z < 23.0 and camera_anchor.z > 4.0:
		near_plane = maxf(0.1, camera_distance - 3.4)
	if not snap:
		var query := PhysicsRayQueryParameters3D.create(pivot, desired, 1)
		var obstruction := get_world_3d().direct_space_state.intersect_ray(query)
		if not obstruction.is_empty():
			if near_plane > 0.1:
				near_plane = camera_distance - 1.65
			else:
				var contact: Vector3 = obstruction.position
				desired = contact.move_toward(pivot, 0.25)
	play_cam.near = near_plane
	play_cam.global_position = desired
	wall_structure.hide_obstructions(desired, camera_anchor + Vector3.UP * 0.9)
	trauma = maxf(0.0, trauma - delta * 2.4)
	var shake := trauma * trauma * 0.22
	play_cam.h_offset = randf_range(-shake, shake)
	play_cam.v_offset = randf_range(-shake, shake)

func _impact(strength: float) -> void:
	if qa_mode:
		return
	trauma = minf(1.0, trauma + strength)
	if hit_stop:
		return
	hit_stop = true
	Engine.time_scale = 0.06
	await get_tree().create_timer(0.04, true, false, true).timeout
	Engine.time_scale = 1.0
	hit_stop = false

func _exit_tree() -> void:
	_end_orbit()
	if hit_stop:
		Engine.time_scale = 1.0

func _set_lane(lane: int) -> void:
	aimed_lane = lane
	wall_structure.set_highlighted_lane(aimed_lane)

func _update_aim() -> void:
	if observing or hold_lane:
		return
	var x := knight_body.global_position.x
	if mouse_aim:
		var origin := play_cam.project_ray_origin(mouse_pos)
		var ray := play_cam.project_ray_normal(mouse_pos)
		if absf(ray.z) > 0.01:
			var distance := (WallContract.WALL_Z - origin.z) / ray.z
			var point := origin + ray * distance
			if point.y > WallContract.FLOOR_Y + WallContract.BRICK_HEIGHT * WallContract.DEFAULT_ROWS and ray.y < -0.01:
				point = origin - ray * origin.y / ray.y
			if distance > 0.0:
				x = point.x
	var nearest := 0
	for lane in WallContract.LANE_X.size():
		if absf(x - WallContract.LANE_X[lane]) < absf(x - WallContract.LANE_X[nearest]):
			nearest = lane
	if nearest != aimed_lane:
		_set_lane(nearest)

func _foot(lane: int) -> Vector3:
	return Vector3(WallContract.LANE_X[lane], 0.0, FOOT_Z)

func _end_orbit() -> void:
	if observing:
		observing = false
		Input.mouse_mode = Input.MOUSE_MODE_VISIBLE
		hold_lane = true

func _notification(what: int) -> void:
	if what == NOTIFICATION_APPLICATION_FOCUS_OUT:
		_end_orbit()

func _unhandled_input(event: InputEvent) -> void:
	if qa_mode:
		return
	if event is InputEventMouseButton and event.button_index == MOUSE_BUTTON_MIDDLE:
		if event.pressed and not defeated:
			observing = true
			Input.mouse_mode = Input.MOUSE_MODE_CAPTURED
		else:
			_end_orbit()
		return
	if event is InputEventMouseMotion:
		if observing:
			var angles := play_cam.rotation_degrees
			angles.y = wrapf(angles.y - event.relative.x * 0.2, -180.0, 180.0)
			angles.x = clampf(angles.x - event.relative.y * 0.16, -68.0, -8.0)
			play_cam.rotation_degrees = angles
			return
		hold_lane = false
		mouse_pos = event.position
		mouse_aim = true
		_update_aim()
		return
	if not event.is_pressed() or event.is_echo():
		return
	var key := KEY_NONE
	if event is InputEventKey:
		key = event.keycode
	if defeated:
		if key in [KEY_ENTER, KEY_KP_ENTER, KEY_R]:
			_restart_night()
		return
	if key == KEY_X:
		_end_orbit()
		play_cam.rotation_degrees = Vector3(-32, 0, 0)
		hold_lane = true
	elif event.is_action_pressed("camera_zoom_toggle"):
		zoom_far = not zoom_far
	elif observing:
		return
	elif key == KEY_T and (day_night.current_phase == Phase.DAY_ROAM or OS.is_debug_build()):
		_apply_lighting(lighting_mode + 1)
	elif key == KEY_N:
		_request_dusk()
	elif event.is_action_pressed("interact_prop"):
		_interact(_closest_prop())
	elif day_night.current_phase != Phase.LIBERATION_ENDING:
		if key == KEY_G or key == KEY_H:
			if wraith_controller.support_enabled:
				wraith_controller.stand_by(aimed_lane if key == KEY_G else -1)
				hud.toast("驻守" + SiegeHUD.LANES[aimed_lane] if key == KEY_G else "亡魂已召回", 1.1)
		elif event.is_action_pressed("repair_wall"):
			var cost := wall_structure.rebuild_lane(aimed_lane, reserve_bricks)
			reserve_bricks -= cost
			if cost > 0:
				foley_audio.play_ui_switch()
				hud.toast("城垛已修砌  ·  储备砖 −%d" % cost)
			else:
				hud.toast("城垛完好" if wall_structure.intact_count(aimed_lane) == 26 else "储备砖不足")
		elif event.is_action_pressed("summon_pry_collapse") or key == KEY_F:
			_order_pry()
		elif event.is_action_pressed("summon_throw_brick"):
			_order_throw()
		elif event.is_action_pressed("cast_necromancer"):
			_order_vortex()

func _order_pry() -> void:
	if not wall_structure.can_collapse_lane(aimed_lane):
		hud.toast("此处已坍塌  ·  按 R 修砌")
	elif wraith_controller.command_pry_collapse(aimed_lane):
		_play_knight(&"Command_Mark", true)
		foley_audio.play_pry()
	else:
		_busy_notice("撬墙")

func _busy_notice(action: String) -> void:
	var remaining := wraith_controller.busy_seconds()
	if action == "投砖":
		remaining = maxf(remaining, wraith_controller.throw_cooldown)
	hud.toast("%s未接令 · 青魂忙碌，还需 %.2f 秒" % [action, remaining], 1.3)

func _on_pry(lane: int) -> void:
	if not defeated:
		wall_structure.trigger_outer_collapse(lane)

func _order_throw() -> void:
	if not wall_structure.can_collapse_lane(aimed_lane):
		hud.toast("此路无砖 · R 修墙，或靠近弩机按 E", 1.6)
		return
	var target := _foot(aimed_lane)
	var nearest: EnemyAgent
	for enemy in enemies:
		if enemy.lane == aimed_lane and (not nearest or enemy.position.z > nearest.position.z):
			nearest = enemy
	if nearest:
		# Lead the march through the windup and ballistic arc, clamped to the gate.
		target = nearest.global_position
		if nearest.pull_timer > 0.0:
			target = nearest.pull_target
		else:
			target.z = minf(EnemyAgent.GATE_Z, target.z + nearest.speed * nearest.slow_factor * 2.35)
		target.y += nearest.hit_height * 0.45
	if wraith_controller.command_throw_brick(aimed_lane, target):
		_play_knight(&"Command_Mark", true)
	else:
		_busy_notice("投砖")

func _on_throw(origin: Vector3, target: Vector3) -> void:
	if not defeated and wall_structure.hurl_single_brick(origin, target, wraith_controller.throw_lane):
		foley_audio.play_throw()

func _order_vortex() -> void:
	if wraith_controller.command_cast_vortex(_foot(aimed_lane)):
		_play_knight(&"Command_Mark", true)
		foley_audio.play_spell()
	else:
		hud.toast("聚敌未接令 · 法师冷却 %.1f 秒" % wraith_controller.vortex_cooldown, 1.3)

func _on_vortex(pos: Vector3, radius: float, duration: float) -> void:
	vortex_center = pos
	vortex_radius = radius
	vortex_time = duration

func _spawn_castle_and_valley_props() -> void:
	var bed: Node3D = SCENE_BED_SANCTUM.instantiate()
	bed.name = "CastleBedSanctum"
	bed.position = Vector3(-3.3, 0.17, 15.2)
	bed.rotation.y = PI * 0.72
	add_child(bed)
	props[bed] = Prop.BED

	var ballista: Node3D = SCENE_BALLISTA.instantiate()
	ballista.name = "CastleBallistaTurret"
	ballista.position = Vector3(6.2, 4.37, 8.95)
	ballista.rotation.y = PI
	add_child(ballista)
	props[ballista] = Prop.BALLISTA
	var yaw_node := ballista.find_child("YawPivot", true, false) as Node3D
	if yaw_node: yaw_node.rotation_degrees.y = -14.0
	var pitch_node := ballista.find_child("PitchPivot", true, false) as Node3D
	if pitch_node: pitch_node.rotation_degrees.x = -12.0

	var cauldron: Node3D = SCENE_CAULDRON.instantiate()
	cauldron.name = "CastleOilCauldron"
	cauldron.position = Vector3(-6.2, 4.37, 8.85)
	cauldron.rotation.y = PI
	add_child(cauldron)
	props[cauldron] = Prop.CAULDRON

	for x in [-1.9, 1.9]:
		var brazier: Node3D = SCENE_SUMMON_BRAZIER.instantiate()
		brazier.position = Vector3(x, 4.37, 10.6)
		add_child(brazier)

	var shrine: Node3D = SCENE_LORE_SHRINE.instantiate()
	shrine.name = "EasterLoreShrine_Keep"
	shrine.position = Vector3(3.3, 0.17, 15.2)
	shrine.rotation.y = -PI * 0.72
	add_child(shrine)
	props[shrine] = Prop.SHRINE

	for key in ["Socket_PropRack_01", "Socket_PropRack_02"]:
		if sockets.has(key):
			var rack: Node3D = SCENE_RACK.instantiate()
			rack.position = sockets[key].global_position
			add_child(rack)

	var loot: Array[PackedScene] = [SCENE_CHEST, SCENE_CACHE]
	var traps: Array[PackedScene] = [SCENE_CALTROPS, SCENE_BARREL, SCENE_RUNE]
	for i in 6:
		_place_prop("Socket_LootSpot_%02d" % (i + 1), loot[i % 2], Prop.CHEST + i % 2)
		var kind := (i + int(i >= 3)) % 3
		_place_prop("Socket_TrapSpot_%02d" % (i + 1), traps[kind], Prop.CALTROPS + kind)

func _place_prop(key: String, scene: PackedScene, kind: int) -> void:
	if not sockets.has(key):
		return
	var prop := scene.instantiate() as Node3D
	prop.position = sockets[key].global_position
	add_child(prop)
	props[prop] = kind
	if kind >= Prop.CALTROPS:
		var beacon := OmniLight3D.new()
		beacon.name = "Armed"
		beacon.position.y = 0.75
		beacon.omni_range = 2.5
		beacon.light_color = Color("61edff")
		beacon.light_energy = 2.2
		prop.add_child(beacon)

func _reset_traps() -> void:
	for prop in props:
		if props[prop] >= Prop.CALTROPS:
			prop.show()
			(prop.get_node("Armed") as OmniLight3D).visible = prop in armed

func _closest_prop() -> Node3D:
	var best: Node3D
	var distance := 3.2
	for prop in props:
		if not prop.visible or prop in armed:
			continue
		var kind := props[prop]
		match kind:
			Prop.BED:
				if day_night.current_phase not in [Phase.DAY_ROAM, Phase.DAWN_REST]:
					continue
			Prop.SHRINE:
				if shrine_read or day_night.current_phase != Phase.DAY_ROAM:
					continue
			Prop.BALLISTA, Prop.CAULDRON:
				if day_night.current_phase != Phase.NIGHT_SIEGE:
					continue
			_:
				if day_night.current_phase != Phase.DAY_ROAM:
					continue
		var d := prop.global_position.distance_to(knight_body.global_position)
		if d <= distance:
			best = prop
			distance = d
	return best

func _prompt(prop: Node3D) -> String:
	if not prop:
		return ""
	var kind := props[prop]
	var wait := 0.0
	if kind == Prop.BALLISTA:
		wait = ballista_cd
	elif kind == Prop.CAULDRON:
		wait = oil_cd
	if wait > 0.0:
		return "%s  ·  冷却 %d 秒" % [PROMPTS[kind], ceili(wait)]
	return "[E] " + PROMPTS[kind]

func _interact(prop: Node3D) -> void:
	if not prop:
		return
	var kind := props[prop]
	match kind:
		Prop.BED:
			_request_dusk()
		Prop.SHRINE:
			shrine_read = true
			reserve_bricks += 8
			hud.toast("「石可再砌，誓不可移。待第三夜尽，归途自开。」  储备砖 +8", 5.0)
		Prop.CHEST, Prop.CACHE:
			supplied = true
			reserve_bricks += 12
			trap_charges += 2
			prop.hide()
			hud.toast("补给入库  ·  储备砖 +12    陷阱 +2")
		Prop.BALLISTA:
			if ballista_cd > 0.0:
				return
			ballista_cd = 10.0
			_fire_ballista(prop, aimed_lane)
		Prop.CAULDRON:
			if oil_cd > 0.0:
				return
			oil_cd = 14.0
			_pour_oil(prop)
		_:
			if trap_charges <= 0:
				hud.toast("缺少陷阱零件  ·  搜索山谷补给")
				return
			trap_charges -= 1
			armed.append(prop)
			(prop.get_node("Armed") as OmniLight3D).show()
			hud.toast(PROMPTS[kind] + "  ·  已就绪")
	foley_audio.play_ui_switch()

func _fire_ballista(turret: Node3D, lane: int) -> void:
	foley_audio.play_throw()
	var bolt := MeshInstance3D.new()
	var shaft := BoxMesh.new()
	shaft.size = Vector3(0.12, 0.12, 2.2)
	var mat := StandardMaterial3D.new()
	mat.albedo_color = Color("955737")
	mat.emission_enabled = true
	mat.emission = Color("ffc575")
	shaft.material = mat
	bolt.mesh = shaft
	fx_root.add_child(bolt)
	bolt.global_position = turret.global_position + Vector3.UP * 1.9
	var start := Vector3(WallContract.LANE_X[lane], 1.15, EnemyAgent.GATE_Z)
	var end := Vector3(start.x, start.y, EnemyAgent.SPAWN_Z - 2.0)
	bolt.look_at(start)
	var flight := bolt.create_tween().set_process_mode(Tween.TWEEN_PROCESS_PHYSICS)
	flight.tween_property(bolt, "global_position", start, 0.12)
	flight.tween_callback(bolt.look_at.bind(end))
	var pierced: Array[EnemyAgent] = []
	flight.tween_method(_advance_bolt.bind(bolt, lane, pierced), start, end, 0.65)
	flight.tween_callback(bolt.queue_free)

func _advance_bolt(pos: Vector3, bolt: Node3D, lane: int, pierced: Array[EnemyAgent]) -> void:
	if not defeated:
		for enemy: EnemyAgent in enemies.duplicate():
			if enemy.lane == lane and enemy not in pierced and enemy.position.z >= pos.z - 0.5:
				pierced.append(enemy)
				_damage(enemy, 110.0, "ballista")
	bolt.global_position = pos

func _pour_oil(pot: Node3D) -> void:
	var pivot := pot.find_child("CauldronPivot", true, false) as Node3D
	if pivot:
		var tip := pivot.create_tween()
		tip.tween_property(pivot, "rotation:x", 1.1, 0.3)
		tip.tween_property(pivot, "rotation:x", 0.0, 0.8)
	foley_audio.play_collapse()
	_burst(Vector3(-6.3, 3.3, 3.9), Color("ff7822"), Vector3(1.6, 2.4, 0.5))
	_burst(_foot(0), Color("ffb432"), Vector3(2.0, 0.2, 3.0))
	for enemy: EnemyAgent in enemies.duplicate():
		if enemy.lane == 0 and enemy.position.z >= FOOT_Z - 3.5:
			enemy.apply_slow(4.0, 0.25)
			_damage(enemy, 95.0, "boiling_oil")

func _trigger_trap(prop: Node3D) -> void:
	armed.erase(prop)
	prop.hide()
	var kind := props[prop]
	var barrel := kind == Prop.BARREL
	_burst(prop.position, Color("ff7026") if barrel else Color("7becff"))
	if barrel:
		foley_audio.play_collapse()
		_impact(0.45)
	else:
		foley_audio.play_spell()
	for enemy: EnemyAgent in enemies.duplicate():
		if enemy.position.distance_to(prop.position) > (4.5 if barrel else 2.8):
			continue
		match kind:
			Prop.CALTROPS:
				enemy.apply_slow(4.0, 0.32)
				bleeding[enemy] = 4.0
			Prop.BARREL:
				_damage(enemy, 160.0, "oil_barrel")
			Prop.RUNE:
				stunned[enemy] = 2.5
				enemy.set_physics_process(false)
				enemy.process_mode = Node.PROCESS_MODE_DISABLED

func _tick_fields(delta: float) -> void:
	vortex_time = maxf(0.0, vortex_time - delta)
	for enemy: EnemyAgent in enemies.duplicate():
		for trap: Node3D in armed.duplicate():
			if enemy.hp > 0.0 and enemy.position.distance_to(trap.position) < 1.45:
				_trigger_trap(trap)
		if enemy.hp <= 0.0:
			continue
		if stunned.has(enemy):
			stunned[enemy] -= delta
			if stunned[enemy] <= 0.0:
				stunned.erase(enemy)
				enemy.process_mode = Node.PROCESS_MODE_INHERIT
				enemy.set_physics_process(true)
		elif vortex_time > 0.0 and enemy.position.distance_to(vortex_center) <= vortex_radius:
			enemy.apply_slow(1.0, 0.25)
			enemy.apply_vortex_pull(vortex_center, 0.12)
		if bleeding.has(enemy):
			var before := ceili(bleeding[enemy])
			bleeding[enemy] -= delta
			if ceili(bleeding[enemy]) < before:
				if bleeding[enemy] <= 0.0:
					bleeding.erase(enemy)
				_damage(enemy, 12.0, "caltrops")

func _apply_lighting(mode: int) -> void:
	lighting_mode = mode % 3
	var env := world_env.environment
	if hdri_cache.has(lighting_mode):
		pano_sky_mat.panorama = hdri_cache[lighting_mode]

	if lighting_mode == 0:
		# Crisp alpine daylight HDRI
		sun_light.light_color = Color(1.0, 0.93, 0.80)
		sun_light.light_energy = 2.15
		sun_light.rotation_degrees = Vector3(-38.0, -36.0, 0.0)
		env.background_energy_multiplier = 1.05
		env.ambient_light_sky_contribution = 0.85
		env.ambient_light_energy = 0.82
		env.tonemap_exposure = 0.96
		env.volumetric_fog_density = 0.0018
		env.volumetric_fog_albedo = Color(0.78, 0.84, 0.92)
		env.fog_light_color = Color(0.68, 0.76, 0.88)
		for pt in brazier_lights:
			pt.light_energy = 0.45
	elif lighting_mode == 1:
		# Stormy dusk siege HDRI + warm braziers + glowing barrier
		sun_light.light_color = Color(0.88, 0.64, 0.52)
		sun_light.light_energy = 0.95
		sun_light.rotation_degrees = Vector3(-22.0, 42.0, 0.0)
		env.background_energy_multiplier = 0.85
		env.ambient_light_sky_contribution = 0.75
		env.ambient_light_energy = 0.52
		env.tonemap_exposure = 1.04
		env.volumetric_fog_density = 0.0058
		env.volumetric_fog_albedo = Color(0.32, 0.36, 0.48)
		env.fog_light_color = Color(0.24, 0.28, 0.40)
		for pt in brazier_lights:
			pt.light_energy = 3.8
	else:
		# Moonlit midnight siege HDRI
		sun_light.light_color = Color(0.42, 0.58, 0.98)
		sun_light.light_energy = 0.72
		sun_light.rotation_degrees = Vector3(-34.0, 26.0, 0.0)
		env.background_energy_multiplier = 0.62
		env.ambient_light_sky_contribution = 0.70
		env.ambient_light_energy = 0.42
		env.tonemap_exposure = 1.08
		env.volumetric_fog_density = 0.0072
		env.volumetric_fog_albedo = Color(0.18, 0.26, 0.44)
		env.fog_light_color = Color(0.12, 0.18, 0.34)
		for pt in brazier_lights:
			pt.light_energy = 4.4

func _request_dusk() -> void:
	if day_night.current_phase in [Phase.DAY_ROAM, Phase.DAWN_REST]:
		day_night.set_phase(Phase.DUSK_WARNING)

func _on_phase(phase: DayNightCycle.Phase) -> void:
	phase_time = 0.0
	hud.clear_toast()
	match phase:
		Phase.DAY_ROAM:
			_apply_lighting(0)
			supplied = false
			armed.clear()
			_reset_traps()
			for prop in props:
				if props[prop] in [Prop.CHEST, Prop.CACHE]:
					prop.show()
			hud.toast("找补给，布一处陷阱，再迎战", 4.5)
		Phase.DUSK_WARNING:
			phase_time = day_night.dusk_warning_duration
			_apply_lighting(1)
			foley_audio.play_ui_switch()
			hud.toast("暮雷已至  ·  结界即将封城")
		Phase.NIGHT_SIEGE:
			night += 1
			_apply_lighting(2)
			checkpoint_bricks = reserve_bricks
			checkpoint_guard = wraith_controller.guard_lane
			checkpoint_wall.clear()
			for lane in 3:
				checkpoint_wall.append(wall_structure.intact_count(lane))
			checkpoint_damage = damage_total
			checkpoint_masonry = damage_by_bricks
			checkpoint_traps.assign(armed)
			_start_night()
		Phase.DAWN_REST:
			wraith_controller.stand_by()
			phase_time = 3.0
			_apply_lighting(0)
			previous_result = "守住第 %d 夜    外塌命中 %d 人次    城门 %d / 500" % [night, night_hits, ceili(gate_hp)]
			wall_structure.rebuild_all_free()
			gate_hp = GATE_MAX
			reserve_bricks += 14
			trap_charges += 2
			hud.toast("守城成功  ·  城门已修复    储备砖 +14    陷阱 +2", 3.0)
		Phase.LIBERATION_ENDING:
			wraith_controller.stand_by()
			_shatter_ring(barrier_body, Color("64eaff"))
			_shatter_ring(outer_boundary_body, Color("ffcb6b"))
			foley_audio.play_shield_shatter()
			_apply_lighting(0)
			sun_light.light_color = Color("ffcb82")
			sun_light.rotation_degrees = Vector3(-18.0, -32.0, 0.0)
			world_env.environment.volumetric_fog_albedo = Color("ffda9e")
			_play_knight(&"Cheer", true)
			hud.toast("胜 利    ◆    三夜已尽，山谷重获自由", 8.0)

func _start_night() -> void:
	night_hits = 0
	previews.clear()
	reports.clear()
	previous_result = ""
	defeated = false
	gate_hp = GATE_MAX
	king_defeated = false
	shield_shattered = false
	ballista_cd = 0.0
	oil_cd = 0.0
	vortex_time = 0.0
	rank_index = 0
	_recall()
	_summon_wraiths()
	wraith_controller.stand_by(checkpoint_guard)
	match night:
		1:
			pending.assign(VANGUARD)
		2:
			pending.assign(COMBINED)
		3:
			pending.assign(ESCORT)
			iron_king = _spawn_enemy("iron_king", 1, 0.0)
	_spawn_rank()
	hud.toast(NIGHT_NAMES[night - 1] + "  ·  敌军来袭")

func _restart_night() -> void:
	for enemy in enemies:
		enemy.remove_from_group(EnemyAgent.GROUP)
		enemy.process_mode = Node.PROCESS_MODE_DISABLED
		enemy.queue_free()
	enemies.clear()
	iron_king = null
	stunned.clear()
	bleeding.clear()
	for child in fx_root.get_children():
		child.queue_free()
	wall_structure.restore_counts(checkpoint_wall)
	reserve_bricks = checkpoint_bricks
	damage_total = checkpoint_damage
	damage_by_bricks = checkpoint_masonry
	armed.assign(checkpoint_traps)
	_reset_traps()
	_start_night()

func _spawn_rank() -> void:
	for lane in 3:
		if pending.is_empty():
			break
		var offset := 0.52 if (rank_index + lane) % 2 == 0 else -0.52
		var kind: String = pending.pop_front()
		_spawn_enemy(kind, lane, offset)
	rank_index += 1
	next_rank = 3.6 - 0.45 * night

func _spawn_enemy(kind: String, lane: int, offset: float) -> EnemyAgent:
	var enemy := EnemyAgent.new()
	enemy.kind = kind
	enemy.lane = lane
	enemy.lateral_offset = offset
	enemy.died.connect(_on_death)
	enemy.gate_attacked.connect(_on_gate_hit)
	enemy.boss_shield_shattered.connect(_on_shatter)
	enemy.boss_enraged.connect(_on_enrage)
	enemies.append(enemy)
	add_child(enemy)
	return enemy

func _on_enrage(_agent: EnemyAgent) -> void:
	for lane: int in [0, 2]:
		_spawn_enemy("skull_runner", lane, -0.65)
		_spawn_enemy("shield_guard", lane, 0.65)
	hud.toast("铁冠王狂暴  ·  两翼援军突袭！", 2.5, true)

func _on_shatter(agent: EnemyAgent) -> void:
	shield_shattered = true
	_burst(agent.global_position + Vector3.UP * 1.7, Color("ffe190"))
	foley_audio.play_shield_shatter()
	_impact(1.0)
	hud.toast("铁冠王重盾粉碎！破甲易伤 10 秒！", 2.8)

func _record_contact(batch: int, enemy_id: int) -> void:
	if defeated or not reports.has(batch):
		return
	var report: Dictionary = reports[batch]
	if not report.hits.has(enemy_id):
		report.hits[enemy_id] = true
		report.missed.erase(enemy_id)
		night_hits += 1

func _on_collapse(lane: int, count: int, origin: Vector3) -> void:
	var missed := {}
	for enemy in enemies:
		if enemy.lane == lane:
			missed[enemy.get_instance_id()] = true
	reports[wall_structure.batch] = {"lane": lane, "count": count, "hits": {}, "missed": missed, "age": 0.0}

	_spawn_collapse_vfx(origin)
	foley_audio.play_collapse()
	_impact(0.68)

func _on_brick_hit(node: Node, amount: float, collapse: bool, _pos: Vector3, _special: String) -> void:
	var enemy := node as EnemyAgent
	if not is_instance_valid(enemy) or defeated:
		return
	if impact_cd <= 0.0:
		foley_audio.play_brick_impact()
		impact_cd = 0.09
	_damage(enemy, amount, "collapse" if collapse else "brick_throw")

func _damage(enemy: EnemyAgent, amount: float, source: String) -> void:
	if defeated or enemy.hp <= 0.0:
		return
	# Credit actual HP removed after shield mitigation, vulnerability and overkill.
	var dealt := enemy.apply_damage(amount, source, source == "collapse")
	damage_total += dealt
	if source in ["collapse", "brick_throw"]:
		damage_by_bricks += dealt

func _brick_share() -> float:
	return 100.0 * damage_by_bricks / damage_total if damage_total > 0.0 else 0.0

func _on_death(enemy: EnemyAgent, _source: String) -> void:
	enemies.erase(enemy)
	stunned.erase(enemy)
	bleeding.erase(enemy)
	enemy.process_mode = Node.PROCESS_MODE_INHERIT
	if enemy == iron_king:
		king_defeated = true
		iron_king = null
	foley_audio.play_enemy_hit()

func _on_gate_hit(amount: float, _pos: Vector3) -> void:
	if defeated:
		return
	gate_hp = maxf(0.0, gate_hp - amount)
	foley_audio.play_gate_hit()
	if gate_hp <= 0.0:
		defeated = true
		wraith_controller.stand_by()
		_end_orbit()
		for enemy in enemies:
			enemy.set_physics_process(false)
		hud.clear_toast()
		_refresh_hud()

func _tick_campaign(delta: float) -> void:
	phase_time = maxf(0.0, phase_time - delta)
	match day_night.current_phase:
		Phase.DUSK_WARNING:
			day_night.dusk_warning_tick.emit(phase_time)
			if phase_time <= 0.0:
				day_night.set_phase(Phase.NIGHT_SIEGE)
		Phase.DAWN_REST:
			if phase_time <= 0.0:
				day_night.set_phase(Phase.DAY_ROAM)
		Phase.NIGHT_SIEGE:
			next_rank -= delta
			if next_rank <= 0.0 and not pending.is_empty():
				_spawn_rank()
			_tick_fields(delta)
			wraith_controller.assess(enemies, delta)
			if enemies.is_empty() and pending.is_empty():
				if night < 3:
					day_night.set_phase(Phase.DAWN_REST)
				elif king_defeated:
					day_night.set_phase(Phase.LIBERATION_ENDING)

func _physics_process(delta: float) -> void:
	if defeated:
		return
	for report: Dictionary in reports.values():
		report.age += delta
	impact_cd = maxf(0.0, impact_cd - delta)
	ballista_cd = maxf(0.0, ballista_cd - delta)
	oil_cd = maxf(0.0, oil_cd - delta)
	if not qa_mode:
		_move_knight(delta)
		_follow_camera(delta)
		_update_aim()
	_tick_campaign(delta)
	_refresh_hud()

func _process(_delta: float) -> void:
	var time := Time.get_ticks_msec() * 0.001
	var energy := 0.45 if lighting_mode == 0 else (3.8 if lighting_mode == 1 else 4.4)
	for i in brazier_lights.size():
		brazier_lights[i].light_energy = energy * (1.0 + 0.09 * sin(13.0 * time + i) + 0.05 * sin(23.0 * time - i))

func _day_hint() -> String:
	var p := knight_body.position
	if supplied and not armed.is_empty():
		return "补给已入库  ·  已布防 %d 处    [N] 迎战" % armed.size()
	if absf(p.x) < 14.0 and p.z > 5.0 and p.z < 25.5:
		return "从城墙下到庭院，走正中后门    按住中键回头看"
	if p.z >= 25.5 and absf(p.x) < 17.5:
		return "出门后沿外墙走到转角，再绕向城前"
	var nearest: Node3D
	for prop in props:
		if not prop.visible or prop in armed:
			continue
		if supplied and props[prop] < Prop.CALTROPS:
			continue
		if not supplied and props[prop] not in [Prop.CHEST, Prop.CACHE]:
			continue
		if not nearest or prop.position.distance_squared_to(p) < nearest.position.distance_squared_to(p):
			nearest = prop
	if not nearest:
		return "按 N 迎战"
	if nearest.position.distance_to(p) <= 3.2:
		return "已到达  ·  [E] " + PROMPTS[props[nearest]]
	var local := (nearest.position - p).rotated(Vector3.UP, -play_cam.rotation.y)
	var arrows := ["↑", "↗", "→", "↘", "↓", "↙", "←", "↖"]
	var arrow: String = arrows[posmod(roundi(atan2(local.x, -local.z) * 4.0 / PI), 8)]
	return "%s  %s  %.0f 米    靠近按 E" % [arrow, "陷阱" if supplied else "补给", local.length()]

func _preview_drop() -> int:
	# Estimate a footprint from the remaining rows, allowing for travel and wind-up.
	var n := wall_structure.intact_count(aimed_lane)
	var delay := wraith_controller.pry_delay(aimed_lane) + 0.95
	var marked := 0
	for enemy in enemies:
		if enemy.lane != aimed_lane or n == 0:
			continue
		var travel := maxf(0, delay - maxf(enemy.pin_time, stunned.get(enemy, 0.0)))
		var slowed := minf(travel, enemy.frost_timer)
		var future := enemy.position.z + (travel - slowed + slowed * enemy.slow_factor) * enemy.speed
		if enemy.pull_timer > 0.0 and vortex_time > delay:
			future = enemy.pull_target.z
		var front := -3.2 if n > 19 else (-1.5 if n > 13 else 0.0)
		if future < front - enemy.hit_radius:
			continue
		if marked == previews.size():
			previews.append(wraith_controller.make_mark(Color("ffc358"), 0.72))
		var ring := previews[marked]
		ring.global_position = enemy.position + Vector3.UP * 0.09
		ring.show()
		marked += 1
	return marked

func _feedback() -> String:
	var phase := day_night.current_phase
	for ring in previews:
		if is_instance_valid(ring):
			ring.hide()
	if phase == Phase.DAY_ROAM:
		return _day_hint()
	if phase == Phase.DAWN_REST:
		return previous_result
	if phase == Phase.LIBERATION_ENDING:
		return "第三夜    外塌命中 %d 人次    城门 %d / 500" % [night_hits, ceili(gate_hp)]
	if phase != Phase.NIGHT_SIEGE:
		return ""
	var result := "本夜外塌命中 %d 人次" % night_hits
	for i in range(wall_structure.batch, 0, -1):
		if not reports.has(i):
			break
		var r: Dictionary = reports[i]
		if r.age >= 1.6 or defeated:
			result += "    上次%s %d 砖 · 命中 %d，漏过 %d" % [SiegeHUD.LANES[r.lane], r.count, r.hits.size(), r.missed.size()]
			break
	return result

func _refresh_hud() -> void:
	var title := "白昼  ·  找补给，布一处陷阱，再迎战"
	match day_night.current_phase:
		Phase.DUSK_WARNING:
			title = "黄昏预警 · %.1f 秒后召回" % phase_time
		Phase.NIGHT_SIEGE:
			title = NIGHT_NAMES[night - 1]
		Phase.DAWN_REST:
			title = "黎明休整 · 城防重建"
		Phase.LIBERATION_ENDING:
			title = "终局解放 · 结界粉碎"
	hud.update_status(title, gate_hp, GATE_MAX, enemies.size() + pending.size(), reserve_bricks,
			trap_charges, _brick_share(), damage_total > 0.0)
	hud.update_feedback(_feedback(), defeated)
	hud.update_boss(iron_king)
	hud.update_orders(wraith_controller, observing, day_night.current_phase == Phase.NIGHT_SIEGE)
	var threat := ""
	var lead_z := -INF
	for enemy in enemies:
		if enemy.lane == aimed_lane:
			lead_z = maxf(lead_z, enemy.position.z)
	if lead_z > -INF:
		threat = "敌距城门 %.1f m" % (EnemyAgent.GATE_Z - lead_z)
		if not defeated and wall_structure.can_collapse_lane(aimed_lane):
			threat += "    金圈预估 %d 人" % _preview_drop()
	hud.update_actions(aimed_lane, wall_structure.intact_count(aimed_lane), threat,
			wraith_controller.vortex_cooldown, _prompt(_closest_prop()), defeated)

func _capture_view(out_dir: String, filename: String, pos: Vector3, target: Vector3, use_play_cam: bool = false, show_hud: bool = false) -> void:
	hud.visible = show_hud
	if use_play_cam:
		play_cam.current = true
	else:
		qa_cam.current = true
		qa_cam.look_at_from_position(pos, target, Vector3.UP)
	for _i in range(6):
		await get_tree().process_frame
		qa_frames += 1
	await RenderingServer.frame_post_draw
	var img := get_viewport().get_texture().get_image()
	var save_path := out_dir.path_join(filename)
	var err := img.save_png(save_path)
	print("[GODOT R5 QA] Saved ", save_path, " (", img.get_width(), "x", img.get_height(), ") err=", err)

func _run_qa_capture() -> void:
	qa_usec = Time.get_ticks_usec()
	qa_frames = 0
	for _i in range(3):
		await get_tree().physics_frame
	_scatter_photogrammetry_nature()

	var out_dir := ProjectSettings.globalize_path("res://../docs/renders/godot_live")
	DirAccess.make_dir_recursive_absolute(out_dir)

	var phys_engine: String = str(ProjectSettings.get_setting("physics/3d/physics_engine", "unknown"))
	print("=== GODOT 4.7 PHASE R4 + R5 REALISTIC PLAYABLE QA ===")
	print("Engine: ", Engine.get_version_info().get("string", "unknown"), " | Renderer: ", RenderingServer.get_current_rendering_method(), " | Physics: ", phys_engine)

	# Verify Day Roam barrier unlock
	day_night.set_phase(Phase.DAY_ROAM)
	var day_roam_unlocked := (not barrier_body.visible) and (not knight_body.get_collision_mask_value(DayNightCycle.LAYER_NIGHT_BARRIER_BIT))

	# Spawn a dramatic realistic horde showcase (Night 3 Iron King + Escort) positioned clearly in front of the wall
	night = 2
	day_night.set_phase(Phase.NIGHT_SIEGE) # transitions to night 3!
	pending.clear()
	for e in enemies.duplicate():
		e.queue_free()
	enemies.clear()
	iron_king = _spawn_enemy("iron_king", 1, 0.0)
	iron_king.global_position = Vector3(0.0, 0.02, -3.2)
	var g1 := _spawn_enemy("shield_guard", 0, -0.4)
	g1.global_position = Vector3(-5.8, 0.02, -2.8)
	var g2 := _spawn_enemy("shield_guard", 1, 1.8)
	g2.global_position = Vector3(2.1, 0.02, -2.4)
	var g3 := _spawn_enemy("sapper", 1, -1.9)
	g3.global_position = Vector3(-2.1, 0.02, -2.6)
	var g4 := _spawn_enemy("skull_runner", 2, 0.3)
	g4.global_position = Vector3(6.2, 0.02, -3.8)
	var r1 := _spawn_enemy("ram", 0, 0.0)
	r1.global_position = Vector3(-6.3, 0.02, -9.2)
	var m1 := _spawn_enemy("mantlet", 2, 0.0)
	m1.global_position = Vector3(6.3, 0.02, -8.5)
	for e in enemies:
		e.set_physics_process(false)

	knight_body.global_position = SPAWN
	knight_visual.rotation.y = PI
	wraith_controller.minion.global_position = Vector3(1.85, WallContract.GALLERY_Y, 7.25)
	wraith_controller.minion.rotation.y = PI
	wraith_controller.necromancer.global_position = Vector3(-2.15, WallContract.GALLERY_Y, 7.65)
	wraith_controller.necromancer.rotation.y = PI
	_set_lane(1)
	_follow_camera(0.0, true)
	_refresh_hud()

	var has_boss_shield := is_instance_valid(iron_king) and iron_king.find_child("BossShield", true, false) != null

	# 1. Daylight HDRI Hero view (HUD hidden)
	_apply_lighting(0)
	barrier_body.visible = false
	await _capture_view(out_dir, "godot_01_day_hero.png", Vector3(17.5, 10.2, -23.5), Vector3(0.0, 5.2, 6.2), false, false)

	# 2. Dusk Storm HDRI + Glowing Rune Barrier + Realistic 7.5-Head Heroes & Iron King Horde (HUD hidden)
	_apply_lighting(1)
	barrier_body.visible = true
	await _capture_view(out_dir, "godot_02_dusk_barrier_wraiths.png", Vector3(-13.8, 8.2, -17.5), Vector3(0.0, 4.4, 5.2), false, false)

	# 3. 32-deg Third-Person Playable Gameplay Cam + Realistic 7.5-Head Heroes + Live Dark-Medieval HUD!
	_apply_lighting(0)
	barrier_body.visible = false
	_follow_camera(0.0, true)
	_refresh_hud()
	await _capture_view(out_dir, "godot_03_knight_gameplay_cam.png", Vector3.ZERO, Vector3.ZERO, true, true)

	# 5. Parapet Close-up of Realistic 7.5-Head Knight Warden & Wraiths beside Running Bond Masonry (HUD hidden)
	await _capture_view(out_dir, "godot_05_parapet_closeup.png", Vector3(3.4, 6.0, 10.6), Vector3(-0.3, 5.15, 7.1), false, false)

	# Measure steady-state rendered FPS (60 uninterrupted frames without PNG disk I/O stalls)
	var bench_start := Time.get_ticks_usec()
	for _bf in range(60):
		await get_tree().process_frame
	var bench_sec := maxf(0.001, float(Time.get_ticks_usec() - bench_start) / 1000000.0)
	var steady_fps := 60.0 / bench_sec

	# 4. Live Wraith Pry -> 4.4m Jolt Outer Collapse Crushing Horde & Shattering Iron King's BossShield!
	_apply_lighting(1)
	barrier_body.visible = true
	for e in enemies:
		e.set_physics_process(true)
	wall_structure.trigger_outer_collapse(1)
	for _step in range(42):
		await get_tree().physics_frame
		qa_frames += 1
	await _capture_view(out_dir, "godot_04_jolt_collapse_live.png", Vector3(9.8, 6.2, -11.5), Vector3(0.0, 2.8, 1.8), false, false)

	# 6. Night 3 Boss Combat HUD + Necromancer Arcane Vortex + Iron King Phase 2 Enraged!
	_apply_lighting(2)
	wraith_controller.command_cast_vortex(Vector3(0.0, 0.05, -3.2))
	if is_instance_valid(iron_king):
		iron_king.global_position = Vector3(0.0, 0.02, -3.4)
		if iron_king.hp > iron_king.max_hp * 0.55:
			_damage(iron_king, iron_king.hp - iron_king.max_hp * 0.48, "collapse")
	_refresh_hud()
	for _step in range(10):
		await get_tree().physics_frame
		qa_frames += 1
	await _capture_view(out_dir, "godot_06_boss_combat_hud.png", Vector3(6.8, 7.4, -10.8), Vector3(0.0, 2.6, 1.0), false, true)

	# Verify Liberation Ending clears BOTH inner and outer rune barriers!
	day_night.set_phase(Phase.LIBERATION_ENDING)
	var liberation_cleared := (not barrier_body.visible) and (not outer_boundary_body.visible)
	print("QA_SUMMARY | BossShield_Loaded=", has_boss_shield,
		" | IronKing_Shield_Shattered=", shield_shattered,
		" | Brick_Damage_Share_Pct=", snappedf(_brick_share(), 0.1),
		" | Total_Damage=", snappedf(damage_total, 1.0),
		" | DayRoam_Barrier_Unlocked=", day_roam_unlocked,
		" | Liberation_Barriers_Cleared=", liberation_cleared,
		" | Steady_FPS_1080p=", snappedf(steady_fps, 1.0))
	print("=== GODOT 4.7 PHASE R4 + R5 REALISTIC PLAYABLE QA COMPLETE ===")
	get_tree().quit(0)

