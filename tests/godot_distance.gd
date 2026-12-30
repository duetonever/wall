extends SceneTree

var failed := false


func check(ok: bool, label: String) -> void:
	if not ok:
		failed = true
		push_error(label)


func _initialize() -> void:
	run.call_deferred()


func triangles(mi: MeshInstance3D) -> int:
	var total := 0
	for i in mi.mesh.get_surface_count():
		total += mi.mesh.surface_get_array_index_len(i) / 3
	return total


func run() -> void:
	var walls := WallStructure.new()
	root.add_child(walls)
	var distant := 0
	var close := 0
	var kinds := {}
	for b in walls.get_children():
		if not b is RigidBody3D:
			continue
		var pieces := b.find_children("*","MeshInstance3D",true,false)
		check(pieces.size() == 2, "LOD count")
		if pieces.size() != 2:
			continue
		var near := pieces[0] as MeshInstance3D
		var far := pieces[1] as MeshInstance3D
		check(near.visibility_range_end == 14 and far.visibility_range_begin == 14, "LOD range")
		check(near.global_transform.is_equal_approx(far.global_transform), "LOD alignment")
		check((near.get_aabb().size-far.get_aabb().size).length() < 0.003, "LOD dimensions")
		check(near.mesh.get_surface_count() == far.mesh.get_surface_count(), "Surface count")
		for i in far.mesh.get_surface_count():
			check(far.get_active_material(i) == near.get_active_material(i), "Shared brick material")
		check(triangles(far) >= 800 and triangles(far) <= 1200, "Distance budget")
		kinds[b.kind] = triangles(far)
		distant += triangles(far)
		close += triangles(near)
	check(kinds.size() == 9, "Missing brick variants")
	check(walls.total_intact_bricks() == 78, "Wall contract")
	var launched := 0
	for lane in 3:
		launched += walls.trigger_outer_collapse(lane)
	check(launched == 78 and walls.total_intact_bricks() == 0, "Full collapse")
	for step in 12:
		await physics_frame
	for b in walls.get_children():
		if b is RigidBody3D:
			check(not b.freeze and b.global_transform.is_finite(), "Dynamic Jolt brick")
	print("Variants ", kinds, " near ", close, " far ", distant, " activated ", launched)
	walls.free()
	await process_frame
	quit(1 if failed else 0)
