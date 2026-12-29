shader_type spatial;
render_mode blend_add, depth_draw_never, cull_disabled, unshaded;

// Sleek translucent energy curtain for Inner Night-Seal Barrier & Outer Day-Boundary Monoliths.
// Keeps WallBay bricks and approaching enemies clearly readable behind the rune veil.

uniform vec4 primary_color : source_color = vec4(0.18, 0.85, 1.0, 1.0);
uniform vec4 accent_color : source_color = vec4(0.56, 0.28, 1.0, 1.0);
uniform float barrier_opacity : hint_range(0.0, 1.0) = 0.42;
uniform float scroll_speed : hint_range(0.0, 3.0) = 0.35;
uniform float grid_scale : hint_range(1.0, 24.0) = 8.0;

void fragment() {
	vec2 uv = UV * vec2(grid_scale, grid_scale * 0.5);
	float wave = sin(uv.y * 6.2831 - TIME * scroll_speed * 2.5) * 0.5 + 0.5;
	float diag_a = abs(fract(uv.x + uv.y * 0.5) - 0.5);
	float diag_b = abs(fract(uv.x - uv.y * 0.5) - 0.5);
	float lattice = smoothstep(0.028, 0.006, min(diag_a, diag_b));

	// Stronger glow near bottom/top rims, very clear through the middle combat sightline
	float edge_rim = pow(1.0 - clamp(UV.y * 2.2, 0.0, 1.0), 1.8) + pow(clamp((UV.y - 0.72) / 0.28, 0.0, 1.0), 2.0);
	float edge_fade = smoothstep(0.0, 0.06, UV.y) * smoothstep(1.0, 0.88, UV.y);

	vec3 col = mix(primary_color.rgb, accent_color.rgb, wave);
	float alpha = (0.06 + lattice * 0.28 + edge_rim * 0.45) * edge_fade * barrier_opacity;

	ALBEDO = col;
	ALPHA = clamp(alpha, 0.0, 0.75);
}
