shader_type spatial;
render_mode blend_mix, depth_draw_opaque, cull_back, diffuse_burley, specular_schlick_ggx;

// Photogrammetry 4-layer terrain splatmap shader for Siege Valley:
//   - Forest meadow floor (world XZ)
//   - Wet rutted siege mud road (centered on X in [-9.2, 9.2], Z < 4.5)
//   - Steep cliff rock (true world-space triplanar, zero UV stretch!)
//   - Stream bed gravel & damp riverbanks near west creek

uniform sampler2D grass_albedo : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D grass_normal : hint_normal, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D grass_orm : filter_linear_mipmap_anisotropic, repeat_enable;

uniform sampler2D mud_albedo : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D mud_normal : hint_normal, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D mud_orm : filter_linear_mipmap_anisotropic, repeat_enable;

uniform sampler2D cliff_albedo : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D cliff_normal : hint_normal, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D cliff_orm : filter_linear_mipmap_anisotropic, repeat_enable;

uniform float grass_scale = 0.24;
uniform float mud_scale = 0.28;
uniform float cliff_scale = 0.16;
uniform float normal_depth = 1.25;

varying vec3 v_world_pos;
varying vec3 v_world_normal;

float hash21(vec2 p) {
	p = fract(p * vec2(123.34, 456.21));
	p += dot(p, p + 45.32);
	return fract(p.x * p.y);
}

float noise2(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	float a = hash21(i);
	float b = hash21(i + vec2(1.0, 0.0));
	float c = hash21(i + vec2(0.0, 1.0));
	float d = hash21(i + vec2(1.0, 1.0));
	return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm2(vec2 p) {
	float v = 0.0;
	float a = 0.5;
	for (int i = 0; i < 3; i++) {
		v += a * noise2(p);
		p *= 2.07;
		a *= 0.5;
	}
	return v;
}

vec3 sample_tri_grad(sampler2D t, vec3 wp, vec3 b, float s, vec3 dpx, vec3 dpy) {
	return textureGrad(t, wp.zy * s, dpx.zy, dpy.zy).rgb * b.x
		 + textureGrad(t, wp.xz * s, dpx.xz, dpy.xz).rgb * b.y
		 + textureGrad(t, wp.xy * s, dpx.xy, dpy.xy).rgb * b.z;
}

void vertex() {
	v_world_pos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	v_world_normal = normalize((MODEL_MATRIX * vec4(NORMAL, 0.0)).xyz);
}

void fragment() {
	vec2 wp_xz = v_world_pos.xz;
	float macro = fbm2(wp_xz * 0.065);
	float detail = fbm2(wp_xz * 0.35);

	// 1. Forest meadow base
	vec2 g_uv = wp_xz * grass_scale;
	vec3 g_col = texture(grass_albedo, g_uv).rgb * mix(vec3(0.76, 0.82, 0.70), vec3(1.02, 1.04, 0.94), macro);
	vec3 g_nrm = texture(grass_normal, g_uv).rgb;
	vec3 g_orm = texture(grass_orm, g_uv).rgb;

	// 2. Siege road mud with wagon ruts & wet puddles (central approach lane)
	float road_edge_noise = (macro - 0.5) * 2.6;
	float road_x = 1.0 - smoothstep(7.4 + road_edge_noise, 10.6 + road_edge_noise, abs(v_world_pos.x));
	float road_z = (1.0 - smoothstep(3.0, 7.2, v_world_pos.z)) * smoothstep(-64.0, -52.0, v_world_pos.z);
	float road_mask = clamp(road_x * road_z, 0.0, 1.0);

	// Twin siege-engine wheel rut bands along the 3 assault lanes (-6.3, 0.0, +6.3)
	float rut_l = exp(-pow(abs(v_world_pos.x + 6.3) - 1.15, 2.0) * 4.5);
	float rut_c = exp(-pow(abs(v_world_pos.x) - 1.25, 2.0) * 4.5);
	float rut_r = exp(-pow(abs(v_world_pos.x - 6.3) - 1.15, 2.0) * 4.5);
	float rut_mask = clamp((rut_l + rut_c + rut_r) * road_mask, 0.0, 1.0);

	vec2 m_uv = wp_xz * mud_scale;
	vec3 m_col = texture(mud_albedo, m_uv).rgb * mix(0.72, 1.02, detail);
	vec3 m_nrm = texture(mud_normal, m_uv).rgb;
	vec3 m_orm = texture(mud_orm, m_uv).rgb;
	// Wet compacted wheel ruts darken & catch specular sky reflections
	float puddle = smoothstep(0.42, 0.72, detail) * rut_mask;
	m_col *= (1.0 - rut_mask * 0.28 - puddle * 0.16);
	float m_rough = mix(clamp(m_orm.g * 0.92, 0.35, 0.96), 0.16, puddle);

	vec3 col = mix(g_col, m_col, road_mask);
	vec3 nrm = mix(g_nrm, m_nrm, road_mask);
	float ao = mix(g_orm.r, m_orm.r, road_mask);
	float rough = mix(clamp(g_orm.g * 0.96, 0.45, 0.98), m_rough, road_mask);

	// 3. Steep cliff triplanar rock (zero texture stretch on canyon walls)
	float slope = 1.0 - clamp(v_world_normal.y, 0.0, 1.0);
	float rock_mask = smoothstep(0.18, 0.42, slope + (macro - 0.5) * 0.14);
	// Evaluate derivatives before branching to preserve filtering at cliff edges.
	vec3 tri_dx = dFdx(v_world_pos * cliff_scale);
	vec3 tri_dy = dFdy(v_world_pos * cliff_scale);
	if (rock_mask > 0.0) {
		vec3 tri_b = pow(abs(v_world_normal), vec3(5.0));
		tri_b /= max(tri_b.x + tri_b.y + tri_b.z, 0.0001);
		vec3 r_col = sample_tri_grad(cliff_albedo, v_world_pos, tri_b, cliff_scale, tri_dx, tri_dy) * mix(0.80, 1.08, detail);
		vec3 r_nrm = sample_tri_grad(cliff_normal, v_world_pos, tri_b, cliff_scale, tri_dx, tri_dy);
		vec3 r_orm = sample_tri_grad(cliff_orm, v_world_pos, tri_b, cliff_scale, tri_dx, tri_dy);

		col = mix(col, r_col, rock_mask);
		nrm = mix(nrm, r_nrm, rock_mask);
		ao = mix(ao, r_orm.r, rock_mask);
		rough = mix(rough, clamp(r_orm.g * 0.95, 0.35, 0.96), rock_mask);
	}

	// Damp riverbanks below Y = -0.35
	float bank_damp = (1.0 - smoothstep(-1.2, -0.1, v_world_pos.y)) * 0.45;
	col *= (1.0 - bank_damp * 0.40);
	rough = mix(rough, 0.25, bank_damp);

	ALBEDO = col;
	NORMAL_MAP = nrm;
	NORMAL_MAP_DEPTH = normal_depth;
	AO = mix(1.0, ao, 0.85);
	ROUGHNESS = rough;
	METALLIC = 0.0;
}
