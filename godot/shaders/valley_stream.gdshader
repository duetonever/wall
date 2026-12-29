shader_type spatial;
render_mode blend_mix, depth_draw_opaque, cull_back, diffuse_burley, specular_schlick_ggx;

// Realistic flowing mountain creek for West Arch Bridge ravine.
uniform vec3 deep_color : source_color = vec3(0.03, 0.09, 0.12);
uniform vec3 shallow_color : source_color = vec3(0.11, 0.22, 0.24);
uniform vec3 foam_color : source_color = vec3(0.84, 0.89, 0.92);
uniform float flow_speed = 0.55;
uniform float ripple_scale = 2.4;

varying vec3 v_world_pos;

float hash21(vec2 p) {
	p = fract(p * vec2(234.34, 435.345));
	p += dot(p, p + 34.23);
	return fract(p.x * p.y);
}

float vnoise(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(
		mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
		mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
		f.y
	);
}

float wave_h(vec2 uv) {
	float t = TIME * flow_speed;
	float w1 = vnoise(uv * ripple_scale + vec2(t * 0.35, t * 1.15));
	float w2 = vnoise(uv * (ripple_scale * 2.3) + vec2(-t * 0.55, t * 1.85));
	return w1 * 0.65 + w2 * 0.35;
}

void vertex() {
	v_world_pos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
}

void fragment() {
	vec2 uv = v_world_pos.xz;
	float e = 0.08;
	float h0 = wave_h(uv);
	float hx = wave_h(uv + vec2(e, 0.0));
	float hz = wave_h(uv + vec2(0.0, e));
	vec3 n_tan = normalize(vec3((h0 - hx) * 2.2, (h0 - hz) * 2.2, 1.0));

	float fresnel = pow(1.0 - clamp(dot(normalize(NORMAL), normalize(VIEW)), 0.0, 1.0), 4.0);
	float foam = smoothstep(0.68, 0.86, h0) * 0.35;
	vec3 col = mix(deep_color, shallow_color, clamp(fresnel * 1.3 + h0 * 0.25, 0.0, 1.0));
	col = mix(col, foam_color, foam);

	ALBEDO = col;
	NORMAL_MAP = n_tan * 0.5 + 0.5;
	NORMAL_MAP_DEPTH = 0.85;
	ROUGHNESS = mix(0.07, 0.55, foam);
	METALLIC = 0.05;
	SPECULAR = 0.85;
}
