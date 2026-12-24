package app.whattoeat.personalai;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.Uri;
import android.os.*;
import android.text.*;
import android.view.View;
import android.view.WindowManager;
import android.widget.*;
import java.util.List;
import org.json.JSONArray;

public final class NearbyActivity extends Activity implements LocationListener {
    private static final String FINE = Manifest.permission.ACCESS_FINE_LOCATION;
    private static final String COARSE = Manifest.permission.ACCESS_COARSE_LOCATION;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable timeout = () -> { cancelLocation(); done("定位超时，请确认系统定位已开启。"); };
    private LocationManager manager;
    private LinearLayout body, results;
    private ScrollView scroll;
    private EditText key, keyword, budget, preference, recent;
    private Spinner radius;
    private TextView note;
    private Button rank;
    private List<AmapPlaces.Place> places;
    private boolean waiting, busy, active;
    private int revision;

    private TextView text(LinearLayout parent, String value, int size) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextSize(size);
        view.setTextColor(0xff47342a);
        view.setPadding(8, 22, 8, 12);
        parent.addView(view);
        return view;
    }
    private EditText input(String hint, int length) {
        EditText view = new EditText(this);
        view.setSingleLine(true);
        view.setSaveEnabled(false);
        view.setHint(hint);
        view.setTextSize(16);
        view.setFilters(new InputFilter[]{ new InputFilter.LengthFilter(length) });
        body.addView(view);
        return view;
    }
    private Button button(String label, Runnable click) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextColor(Color.WHITE);
        b.setBackgroundColor(0xffad391e);
        b.setOnClickListener(v -> { if (!busy) click.run(); });
        body.addView(b);
        return b;
    }
    private String value(EditText e) { return e.getText().toString().trim(); }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        manager = (LocationManager) getSystemService(LOCATION_SERVICE);
        scroll = new ScrollView(this);
        scroll.setFitsSystemWindows(true);
        body = new LinearLayout(this);
        body.setOrientation(LinearLayout.VERTICAL);
        int pad = Math.round(20 * getResources().getDisplayMetrics().density);
        body.setPadding(pad, pad, pad, 2 * pad);
        body.setBackgroundColor(0xfffbf7ef);
        scroll.addView(body);
        setContentView(scroll);
        text(body, "附近吃什么？", 26);
        text(body, "只在查询时获取位置并发送给高德。设定预算后自动排除人均未知的餐厅。", 14);
        key = input("高德 Web 服务 Key", 128);
        key.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        if (Build.VERSION.SDK_INT >= 26) key.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        radius = new Spinner(this);
        radius.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item,
            new String[]{"500 米", "1 公里", "3 公里", "5 公里"}));
        radius.setSelection(1);
        body.addView(radius);
        keyword = input("菜系或关键词（选填）", 40);
        budget = input("人均上限（元），不填则不限", 6);
        budget.setInputType(InputType.TYPE_CLASS_NUMBER);
        if (PersonalAiActivity.session.label() != null) {
            preference = input("用餐偏好", 240);
            recent = input("最近吃过的菜", 240);
            preference.setText(getIntent().getStringExtra("preference"));
            recent.setText(getIntent().getStringExtra("recent"));
        }
        button("定位并找餐厅", this::start);
        note = text(body, "", 15);
        results = new LinearLayout(this);
        results.setOrientation(LinearLayout.VERTICAL);
        body.addView(results);
        rank = button("用我的 AI 重新排序", this::rerank);
        rank.setVisibility(View.GONE);
        if (preference != null) text(body, "重新排序会发送候选店名、类型、距离、评分、人均、偏好及近期餐食。店名可能透露大致位置。", 13);
        Button external = button("直接在高德搜索美食 ↗", () -> open(Uri.parse(
            "https://uri.amap.com/search?keyword=%E7%BE%8E%E9%A3%9F&src=WhatToEat&callnative=1")));
        external.setBackgroundColor(Color.TRANSPARENT);
        external.setTextColor(0xffad391e);
        TextWatcher changes = new TextWatcher() {
            public void beforeTextChanged(CharSequence s, int a, int b, int c) {}
            public void onTextChanged(CharSequence s, int a, int b, int c) {}
            public void afterTextChanged(Editable s) { resetResults(); }
        };
        budget.addTextChangedListener(changes);
        keyword.addTextChangedListener(changes);
        radius.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            public void onItemSelected(AdapterView<?> a, View v, int i, long id) { resetResults(); }
            public void onNothingSelected(AdapterView<?> a) {}
        });
    }

    private void resetResults() {
        if (busy) return;
        results.removeAllViews();
        places = null;
        note.setText("");
        rank.setVisibility(View.GONE);
    }
    private void lock(boolean value) {
        busy = value;
        for (int i = 0; i < body.getChildCount(); i++) body.getChildAt(i).setEnabled(!value);
    }
    private void done(String msg) {
        lock(false);
        note.setText(msg);
        scroll.post(() -> scroll.smoothScrollTo(0, Math.max(0, note.getTop() - 45)));
    }
    private boolean granted(String permission) {
        return checkCallingOrSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }
    private void start() {
        resetResults();
        if (!value(key).matches("[A-Za-z0-9_-]{16,128}")) { done("请填写高德 Web 服务 Key。"); return; }
        String amount = value(budget);
        if (!amount.isEmpty() && (!amount.matches("[0-9]{1,6}") || Integer.parseInt(amount) < 1 ||
            Integer.parseInt(amount) > 100000)) { done("请检查人均预算。"); return; }
        if (!granted(COARSE) && !granted(FINE) && Build.VERSION.SDK_INT >= 23) {
            requestPermissions(new String[]{COARSE, FINE}, 71);
            return;
        }
        locate();
    }
    @Override public void onRequestPermissionsResult(int code, String[] names, int[] grants) {
        super.onRequestPermissionsResult(code, names, grants);
        if (code != 71) return;
        if (!granted(COARSE) && !granted(FINE)) done("未授权定位。可在系统设置中允许，或直接使用地图。");
        else if (active) locate();
    }

    @SuppressWarnings("deprecation")
    private void locate() {
        if (busy || !active) return;
        lock(true);
        note.setText("正在定位…");
        for (String provider : new String[]{LocationManager.NETWORK_PROVIDER, LocationManager.GPS_PROVIDER}) {
            if (provider.equals(LocationManager.GPS_PROVIDER) && !granted(FINE)) continue;
            try {
                if (!manager.isProviderEnabled(provider)) continue;
                manager.requestSingleUpdate(provider, this, Looper.getMainLooper());
                waiting = true;
            } catch (SecurityException | IllegalArgumentException ignored) {}
        }
        if (waiting) handler.postDelayed(timeout, 20000);
        else done("没有可用的定位服务，请检查定位权限和系统设置。");
    }
    private void cancelLocation() {
        handler.removeCallbacks(timeout);
        if (waiting) {
            waiting = false;
            try { manager.removeUpdates(this); } catch (SecurityException ignored) {}
        }
    }
    @Override protected void onStart() { super.onStart(); active = true; }
    @Override protected void onStop() {
        active = false;
        revision++;
        cancelLocation();
        if (busy) done("已停止显示本次请求。");
        super.onStop();
    }
    @Override public void onLocationChanged(Location fix) {
        if (!waiting || !active) return;
        cancelLocation();
        final int range = AmapPlaces.RADII[radius.getSelectedItemPosition()];
        final String secret = value(key), term = value(keyword);
        final int price = value(budget).isEmpty() ? 0 : Integer.parseInt(value(budget));
        note.setText("正在搜索高德地图…");
        run(() -> {
            List<AmapPlaces.Place> list = AmapPlaces.search(fix, secret, range, price, term);
            return () -> {
                places = list;
                int[] indexes = new int[Math.min(3, list.size())];
                for (int i = 0; i < indexes.length; i++) indexes[i] = i;
                display(indexes, fix.getAccuracy() > range ? "定位精度较低，结果仅供参考" : "按评分和距离推荐");
            };
        });
    }
    @Override public void onStatusChanged(String provider, int status, Bundle extras) {}
    @Override public void onProviderEnabled(String provider) {}
    @Override public void onProviderDisabled(String provider) {}

    private interface Work { Runnable perform() throws Exception; }
    private void run(Work work) {
        int request = ++revision;
        new Thread(() -> {
            Runnable action;
            try { action = work.perform(); }
            catch (PersonalAi.Failure fail) { action = () -> done(fail.getMessage()); }
            catch (Exception e) { action = () -> done("请求失败，请检查网络、权限或模型。"); }
            final Runnable publish = action;
            handler.post(() -> { if (active && request == revision) publish.run(); });
        }, "NearbySearch").start();
    }
    private void rerank() {
        if (places == null || preference == null) return;
        final String taste = value(preference), meals = value(recent);
        final List<AmapPlaces.Place> list = places;
        lock(true);
        note.setText("正在按个人偏好排序…");
        run(() -> {
            JSONArray choices = new JSONArray();
            for (int i = 0; i < list.size(); i++) choices.put(list.get(i).summary(i + 1));
            int[] ids = PersonalAiActivity.session.rank(choices, taste, meals);
            return () -> display(ids, "个人 AI 推荐");
        });
    }
    private void open(Uri uri) {
        try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); }
        catch (Exception e) { Toast.makeText(this, "无法打开地图", Toast.LENGTH_SHORT).show(); }
    }
    private void display(int[] ids, String heading) {
        results.removeAllViews();
        for (int i : ids) {
            AmapPlaces.Place p = places.get(i);
            TextView link = text(results, p.name + " ↗\n直线 " + p.metres + " 米 · " +
                (p.cost > 0 ? "人均 ¥" + p.cost : "人均未知") +
                (p.rating > 0 ? " · " + p.rating + " 分" : "") + "\n" + p.address, 16);
            link.setTextColor(0xff953319);
            link.setOnClickListener(v -> open(Uri.parse("https://uri.amap.com/marker").buildUpon()
                .appendQueryParameter("position", p.point).appendQueryParameter("name", p.name)
                .appendQueryParameter("coordinate", "gaode").appendQueryParameter("src", "WhatToEat")
                .appendQueryParameter("callnative", "1").build()));
        }
        rank.setVisibility(ids.length >= 2 && preference != null ? View.VISIBLE : View.GONE);
        done(ids.length == 0 ? "未找到匹配餐厅，请扩大范围或取消预算上限。" : heading + " · 点击查看地图");
    }
}
