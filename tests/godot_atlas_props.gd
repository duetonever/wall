extends SceneTree

const PARTS := {
	"brick_cache": 7, "rune_trap": 11, "loot_chest": 15,
	"castle_rack": 16, "oil_barrel": 10, "caltrops": 2,
	"king_crown_shield": 1, "enemy_mantlet": 3, "enemy_ram": 5,
	"castle_bed_sanctum": 1, "easter_lore_shrine": 1,
}
const PIVOTS := {
	"rune_trap": ["Trigger"], "loot_chest": ["Lid"], "oil_barrel": ["Fuse"],
	"enemy_mantlet": ["wheel_l", "wheel_r"],
	"enemy_ram": ["wheel_fl", "wheel_fr", "wheel_rl", "wheel_rr"],
}
const SIEGE := ["king_crown_shield", "enemy_mantlet", "enemy_ram"]
var failed := false


func _initialize() -> void:
	run.call_deferred()


func check(ok: bool, label: String) -> void:
	if not ok:
		push_error(label)
		failed = true


func inspect_prop(id: String) -> void:
	var family := "siege" if id in SIEGE else "props"
	var size := 2048 if id in SIEGE or id in ["castle_bed_sanctum", "easter_lore_shrine"] else 1024
	var packed := load("res://assets/%s/%s.glb" % [family, id]) as PackedScene
	check(packed != null, id + " import")
	if not packed:
		return
	var prop := packed.instantiate()
	root.add_child(prop)
	var meshes := prop.find_children("*", "MeshInstance3D", true, false)
	if prop is MeshInstance3D:
		meshes.append(prop)
	check(meshes.size() == PARTS[id], id + " parts")
	var shared: BaseMaterial3D
	for item in meshes:
		var mesh := (item as MeshInstance3D).mesh
		check(mesh.get_surface_count() == 1, id + " surfaces")
		var mat := mesh.surface_get_material(0) as BaseMaterial3D
		check(mat != null, id + " material")
		if not mat:
			continue
		if not shared:
			shared = mat
		check(mat == shared, id + " shared material")
		check(mat.normal_enabled and mat.normal_texture != null and mat.albedo_texture != null, id + " PBR")
		if mat.normal_texture and mat.albedo_texture:
			check(mat.albedo_texture.get_width() == size and mat.normal_texture.get_width() == size, id + " atlas size")
	for pivot in PIVOTS.get(id, []):
		var node := prop.find_child(pivot, true, false) as Node3D
		check(node != null and node.global_transform.is_finite(), id + " " + pivot)
	print(id, " checked ", meshes.size(), " meshes, ", PIVOTS.get(id, []).size(), " pivots, atlas ", size)
	prop.free()


func run() -> void:
	for id in PARTS:
		inspect_prop(id)
	# Exercise the actual skinned king's attached shield, separate from the display prop.
	var scene := Node3D.new()
	root.add_child(scene)
	var king := EnemyAgent.new()
	king.kind = "iron_king"
	scene.add_child(king)
	king.set_physics_process(false)
	await physics_frame
	var mounted := king.find_child("BossShield", true, false) as MeshInstance3D
	check(mounted and mounted.visible and king.shield_active, "king shield mounted")
	king.apply_damage(10.0, "brick", true)
	var loose := scene.get_node_or_null("DetachedBossShield") as RigidBody3D
	check(loose != null and not king.shield_active, "king shield released")
	if mounted and loose:
		var visual := loose.get_child(0) as MeshInstance3D
		check(not mounted.visible and visual.mesh == mounted.mesh, "detached mesh and atlas")
		var initial := loose.global_position
		for i in 6:
			await physics_frame
		check(loose.global_transform.is_finite() and loose.global_position.distance_to(initial) > 0.01, "detached motion")
		print("BossShield detached, displacement ", loose.global_position.distance_to(initial))
	scene.free()
	quit(1 if failed else 0)
