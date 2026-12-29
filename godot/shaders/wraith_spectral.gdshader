shader_type spatial;
render_mode blend_add, depth_draw_never, cull_back, unshaded;

// Additive spectral Fresnel rim overlay for Wraith Minions and Necromancers.
// Preserves 100% of the underlying baked albedo/normal/ORM textures with zero alpha sorting issues.

uniform vec4 rim_color : source_color = vec4(0.22, 0.92, 0.96, 1.0);
uniform float rim_power : hint_range(1.0, 6.0) = 2.8;
uniform float rim_intensity : hint_range(0.0, 4.0) = 1.15;
uniform float pulse_speed : hint_range(0.0, 6.0) = 2.4;
uniform float cast_boost : hint_range(0.0, 3.0) = 0.0;

varying vec3 world_pos;

void vertex() {
	world_pos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
}

void fragment() {
	float fresnel = pow(1.0 - clamp(dot(normalize(NORMAL), normalize(VIEW)), 0.0, 1.0), rim_power);
	float flow = 0.5 + 0.5 * sin(world_pos.y * 5.0 - TIME * pulse_speed + world_pos.x * 2.0);
	float wisp = mix(0.65, 1.2, flow);
	ALBEDO = rim_color.rgb * fresnel * (rim_intensity + cast_boost) * wisp;
	ALPHA = clamp(fresnel * 0.9, 0.0, 1.0);
}
