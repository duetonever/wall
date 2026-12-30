extends SceneTree

# Validate imported geometry rather than an editor thumbnail or shader mock.
func _initialize() -> void:
	var scene := preload("res://assets/world/horizon_mountains.glb").instantiate()
	var mountain := scene.find_child("Horizon_basalt_mist", true, false) as MeshInstance3D
	if not mountain or not mountain.mesh or mountain.mesh.get_surface_count() != 1:
		push_error("Horizon import")
		scene.free()
		quit(1)
		return
	var mesh := mountain.mesh as ArrayMesh
	var material := mesh.surface_get_material(0) as BaseMaterial3D
	var ok := material != null and material.albedo_texture != null and material.normal_enabled
	ok = ok and material.normal_texture != null and mesh.surface_get_array_index_len(0) == 64512 * 3
	if ok:
		for tex in [material.albedo_texture, material.normal_texture]:
			ok = ok and tex.get_width() == 2048 and tex.get_height() == 256
	var bounds := mesh.get_aabb()
	ok = ok and bounds.size.x > 440 and bounds.size.z > 440 and bounds.end.y > 80
	print("Horizon bounds ", bounds, " triangles ", mesh.surface_get_array_index_len(0) / 3, " PBR ", ok)
	scene.free()
	quit(0 if ok else 1)
