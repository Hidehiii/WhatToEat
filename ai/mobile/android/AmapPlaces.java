package app.whattoeat.personalai;

import android.location.Location;
import android.net.Uri;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import javax.net.ssl.HttpsURLConnection;

final class AmapPlaces {
    static final int[] RADII = {500, 1000, 3000, 5000};

    static final class Place {
        String name, address, type, point;
        int metres;
        double cost, rating;
        double score(int radius) { return (rating > 0 ? rating : 3.5) - 1.5 * metres / radius; }
        JSONObject summary(int id) throws Exception {
            return new JSONObject().put("id", id).put("name", name).put("type", type)
                .put("metres", metres).put("rating", rating > 0 ? rating : JSONObject.NULL)
                .put("cost", cost > 0 ? cost : JSONObject.NULL);
        }
    }

    private static JSONObject get(Uri.Builder uri, String key) throws Exception {
        URL url = new URL(uri.appendQueryParameter("key", key).build().toString());
        HttpsURLConnection c = (HttpsURLConnection) url.openConnection();
        try {
            c.setInstanceFollowRedirects(false);
            c.setUseCaches(false);
            c.setConnectTimeout(10000);
            c.setReadTimeout(15000);
            if (c.getResponseCode() != 200) throw new PersonalAi.Failure("连接高德失败。");
            try (InputStream in = c.getInputStream()) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] chunk = new byte[4096];
                int n;
                while ((n = in.read(chunk)) != -1) {
                    if (out.size() + n > 524288) throw new PersonalAi.Failure("地图响应过大。");
                    out.write(chunk, 0, n);
                }
                JSONObject res = new JSONObject(out.toString("UTF-8"));
                if (!"1".equals(res.optString("status")))
                    throw new PersonalAi.Failure("请检查高德 Web 服务 Key、接口权限和额度。");
                return res;
            }
        } finally { c.disconnect(); }
    }

    private static double[] coords(String value) {
        if (!value.matches("-?[0-9]+(\\.[0-9]+)?,-?[0-9]+(\\.[0-9]+)?")) return null;
        String[] pair = value.split(",");
        double lng = Double.parseDouble(pair[0]), lat = Double.parseDouble(pair[1]);
        return Math.abs(lng) <= 180 && Math.abs(lat) <= 90 ? new double[]{lng, lat} : null;
    }

    private static String clean(JSONObject obj, String field) {
        return obj.opt(field) instanceof String ? obj.optString(field).trim() : "";
    }

    private static double number(JSONObject obj, String field) {
        double n = obj != null ? obj.optDouble(field, 0) : 0;
        return n > 0 && !Double.isInfinite(n) ? n : 0;
    }

    static List<Place> search(Location fix, String key, int radius, int budget, String keyword) throws Exception {
        String gps = String.format(Locale.US, "%.6f,%.6f", fix.getLongitude(), fix.getLatitude());
        JSONObject convert = get(Uri.parse("https://restapi.amap.com/v3/assistant/coordinate/convert")
            .buildUpon().appendQueryParameter("locations", gps).appendQueryParameter("coordsys", "gps"), key);
        double[] center = coords(convert.optString("locations"));
        if (center == null) throw new PersonalAi.Failure("坐标转换失败。");
        String location = String.format(Locale.US, "%.6f,%.6f", center[0], center[1]);
        Uri.Builder query = Uri.parse("https://restapi.amap.com/v5/place/around").buildUpon()
            .appendQueryParameter("location", location).appendQueryParameter("radius", String.valueOf(radius))
            .appendQueryParameter("types", "050000").appendQueryParameter("page_size", "25")
            .appendQueryParameter("show_fields", "business").appendQueryParameter("sortrule", "weight");
        if (!keyword.isEmpty()) query.appendQueryParameter("keywords", keyword);
        JSONArray pois = get(query, key).getJSONArray("pois");
        HashSet<String> seen = new HashSet<>();
        List<Place> matches = new ArrayList<>();
        for (int i = 0; i < Math.min(25, pois.length()); i++) {
            JSONObject item = pois.optJSONObject(i);
            if (item == null) continue;
            String code = clean(item, "typecode");
            if (!code.isEmpty() && !code.startsWith("05")) continue;
            Place p = new Place();
            p.name = clean(item, "name");
            p.point = clean(item, "location");
            double[] pos = coords(p.point);
            if (pos == null || p.name.isEmpty()) continue;
            float[] d = new float[1];
            Location.distanceBetween(center[1], center[0], pos[1], pos[0], d);
            if (d[0] > radius) continue;
            p.metres = Math.round(d[0]);
            JSONObject business = item.optJSONObject("business");
            p.cost = number(business, "cost");
            if (budget > 0 && (p.cost == 0 || p.cost > budget)) continue;
            String id = clean(item, "id");
            if (!seen.add(id.isEmpty() ? p.name + p.point : id)) continue;
            p.rating = number(business, "rating");
            if (p.rating > 5) p.rating = 0;
            p.address = clean(item, "address");
            String type = clean(item, "type");
            p.type = type.substring(type.lastIndexOf(';') + 1);
            matches.add(p);
        }
        Collections.sort(matches, (a, b) -> Double.compare(b.score(radius), a.score(radius)));
        return matches.subList(0, Math.min(12, matches.size()));
    }
}
