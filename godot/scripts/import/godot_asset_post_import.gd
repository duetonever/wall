@tool
extends EditorScenePostImport

## Attach this script in Godot's Advanced Import Settings for citadel_fortress.glb
## and siege_valley.glb. It maps -colonly StaticBody3D proxies to Layer 1 (world_static),
## verifies WallBay sockets, and tags Socket_* empties into discoverable scene groups.

const EXPECTED_WALL_BAYS := {
	"Socket_WallBay_L": Vector3(-6.3, 0.17, 5.8),
	"Socket_WallBay_C": Vector3(0.0, 0.17, 5.8),
	"Socket_WallBay_R": Vector3(6.3, 0.17, 5.8),
}

func _post_import(scene: Node) -> Object:
	_walk(scene)
	return scene

func _walk(node: Node) -> void:
	if node is StaticBody3D:
		# Layer 1: world_static (bit 0)
		node.collision_layer = 1
		node.collision_mask = 0

	var node_name := node.name
	if node is Node3D and node_name.begins_with("Socket_"):
		if EXPECTED_WALL_BAYS.has(node_name):
			var expected: Vector3 = EXPECTED_WALL_BAYS[node_name]
			if node.position.distance_to(expected) > 0.01:
				push_warning("WallBay mismatch on %s: got %s, expected %s" % [node_name, node.position, expected])
			node.add_to_group("wall_bay_sockets", true)
		elif node_name.begins_with("Socket_NightBarrier_"):
			node.add_to_group("night_barrier_sockets", true)
		elif node_name.begins_with("Socket_DayBoundary_"):
			node.add_to_group("day_boundary_sockets", true)
		elif node_name.begins_with("Socket_LootSpot_"):
			node.add_to_group("loot_sockets", true)
		elif node_name.begins_with("Socket_TrapSpot_"):
			node.add_to_group("trap_sockets", true)
		elif node_name.begins_with("Socket_EnemySpawn_"):
			node.add_to_group("enemy_spawn_sockets", true)
		elif node_name.begins_with("Socket_Brazier_"):
			node.add_to_group("brazier_sockets", true)

	for child in node.get_children():
		_walk(child)
