package app.whattoeat.personalai;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputFilter;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.*;
import java.util.concurrent.atomic.AtomicBoolean;

public final class PersonalAiActivity extends Activity {
    private static final int RED = 0xffad391e, INK = 0xff322924, MUTED = 0xff76665a;
    static final PersonalAi session = new PersonalAi();
    private static final Handler main = new Handler(Looper.getMainLooper());
    private static final AtomicBoolean busy = new AtomicBoolean();
    private LinearLayout page;
    private ScrollView scroll;
    private TextView message;
    private EditText choices, recent, preference;
    private boolean custom, connected;

    private static int dp(Activity a, int n) {
        return (int) (n * a.getResources().getDisplayMetrics().density + .5f);
    }

    private static GradientDrawable bg(int color, int radius) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(color);
        shape.setCornerRadius(radius);
        return shape;
    }

    public static void attach(final Activity host) {
        host.getWindow().getDecorView().post(() -> {
            if (host.isFinishing()) return;
            Button open = new Button(host);
            open.setText("我的 AI ↗");
            open.setTextColor(Color.WHITE);
            open.setBackground(bg(RED, dp(host, 24)));
            open.setOnClickListener(v -> host.startActivity(new Intent(host, PersonalAiActivity.class)));
            FrameLayout.LayoutParams position = new FrameLayout.LayoutParams(dp(host, 112), dp(host, 46),
                Gravity.END | Gravity.BOTTOM);
            position.setMargins(dp(host, 16), 0, dp(host, 16), dp(host, 94));
            host.addContentView(open, position);
        });
    }

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        scroll = new ScrollView(this);
        scroll.setBackgroundColor(0xfffbf7ef);
        scroll.setFitsSystemWindows(true);
        page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        int pad = dp(this, 22);
        page.setPadding(pad, pad, pad, pad * 2);
        scroll.addView(page);
        setContentView(scroll);
        render();
    }

    @Override protected void onResume() {
        super.onResume();
        if (connected != (session.label() != null)) render();
    }

    private void add(View v) {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, -2);
        p.topMargin = dp(this, 12);
        page.addView(v, p);
    }

    private TextView text(String content, int size, int color) {
        TextView v = new TextView(this);
        v.setText(content);
        v.setTextColor(color);
        v.setTextSize(size);
        add(v);
        return v;
    }

    private EditText field(String hint, int limit, boolean secret) {
        EditText input = new EditText(this);
        input.setTextSize(16);
        input.setTextColor(INK);
        input.setHintTextColor(MUTED);
        input.setHint(hint);
        input.setSaveEnabled(false);
        input.setSingleLine(true);
        input.setFilters(new InputFilter[]{new InputFilter.LengthFilter(limit)});
        if (secret) {
            input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
            if (android.os.Build.VERSION.SDK_INT >= 26)
                input.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        }
        int pad = dp(this, 14);
        input.setPadding(pad, pad, pad, pad);
        input.setBackground(bg(Color.WHITE, pad));
        add(input);
        return input;
    }

    private void button(String label, boolean primary, Runnable click) {
        Button b = new Button(this);
        b.setAllCaps(false);
        b.setText(label);
        b.setTextColor(primary ? Color.WHITE : RED);
        b.setBackground(bg(primary ? RED : 0xfff5e9dc, dp(this, 14)));
        b.setOnClickListener(v -> { if (!busy.get()) click.run(); });
        add(b);
    }

    private static String val(EditText input) { return input.getText().toString().trim(); }

    private void show(String note) {
        message.setText(note);
        scroll.smoothScrollTo(0, 0);
    }

    private void render() {
        page.removeAllViews();
        String account = session.label();
        connected = account != null;
        text(connected ? "今天吃什么？" : "连接我的 AI", 28, INK);
        message = text("", 16, RED);
        button("附近吃什么？ · 定位找餐厅", false, () -> {
            Intent find = new Intent(this, NearbyActivity.class);
            if (connected) {
                find.putExtra("preference", val(preference));
                find.putExtra("recent", val(recent));
            }
            startActivity(find);
        });
        if (connected) {
            text(account, 15, MUTED);
            button("断开连接", false, () -> { session.clear(); custom = false; render(); });
            choices = field("候选菜品，每行一道，可附价格", 852, false);
            choices.setSingleLine(false);
            choices.setMinLines(3);
            choices.setGravity(Gravity.TOP);
            preference = field("口味和预算，例如清淡、30 元", 240, false);
            recent = field("最近吃过的菜（选填）", 240, false);
            button("填入示例菜单", false, () -> {
                if (val(choices).isEmpty()) choices.setText("白切鸡饭 24 元\n牛肉面 22 元\n番茄鸡蛋饭 18 元");
                else show("请先清空候选菜品。");
            });
            text("仅将以上内容发送给所选服务商。请勿填写电话、地址或订单号。", 14, MUTED);
            button("帮我选一道", true, () -> {
                String a = val(choices), b = val(preference), c = val(recent);
                runRequest(() -> session.pick(a, b, c));
            });
        } else if (custom) {
            text("请选择你的服务地址", 15, MUTED);
            Spinner providers = new Spinner(this);
            ArrayAdapter<String> adapter = new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item,
                PersonalAi.BASES);
            providers.setAdapter(adapter);
            add(providers);
            EditText model = field("模型 ID", 160, false);
            EditText secret = field("个人 API Key", 2048, true);
            providers.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
                public void onItemSelected(AdapterView<?> p, View v, int i, long id) {
                    secret.setText(""); model.setText("");
                }
                public void onNothingSelected(AdapterView<?> p) {}
            });
            text("测试会发送一次简短请求，可能产生费用。", 14, MUTED);
            button("测试并连接", true, () -> {
                int pos = providers.getSelectedItemPosition();
                String name = val(model), key = val(secret);
                secret.setText("");
                runRequest(() -> { session.connect(pos, name, key); return null; });
            });
            button("使用 OpenRouter 账号授权", false, () -> { custom = false; render(); });
        } else {
            text("在浏览器中登录 OpenRouter，授权后复制一次性授权码，回到这里粘贴。请勿向他人分享授权码。", 16, MUTED);
            if (session.waiting()) {
                EditText code = field("一次性授权码（10 分钟内有效）", 2048, true);
                button("完成授权", true, () -> {
                    String value = val(code);
                    code.setText("");
                    runRequest(() -> { session.finish(value); return null; });
                });
                button("重新开始", false, () -> { session.clear(); render(); });
            } else {
                EditText model = field("模型 ID，默认 openrouter/free", 160, false);
                button("前往 OpenRouter 授权", true, () -> {
                    try {
                        Uri url = Uri.parse(session.begin(val(model)));
                        main.postDelayed(session::expire, 600100L);
                        render();
                        startActivity(new Intent(Intent.ACTION_VIEW, url));
                    } catch (Exception e) {
                        session.clear(); render(); show("请检查模型 ID 和浏览器。");
                    }
                });
            }
            button("自定义 API", false, () -> { session.clear(); custom = true; render(); });
        }
        text("使用个人账号额度，凭证只保存在运行内存中，最多使用一小时。断开连接后仍可在服务商处撤销密钥。", 14, MUTED);
        scroll.scrollTo(0, 0);
    }

    private interface Work { String execute() throws Exception; }

    private void runRequest(Work work) {
        if (!busy.compareAndSet(false, true)) return;
        show("正在请求个人 AI…");
        for (int i = 0; i < page.getChildCount(); i++) page.getChildAt(i).setEnabled(false);
        new Thread(() -> {
            String result;
            try {
                result = work.execute();
                if (result == null) main.postDelayed(session::expire, 3600100L);
            } catch (PersonalAi.Failure e) { result = e.getMessage(); }
            catch (Exception e) { result = "请求失败，请检查网络、模型和服务商返回格式。"; }
            final String output = result;
            main.post(() -> {
                busy.set(false);
                if (isFinishing() || isDestroyed()) return;
                for (int i = 0; i < page.getChildCount(); i++) page.getChildAt(i).setEnabled(true);
                if (output == null || connected != (session.label() != null) || (!connected && !custom && !session.waiting()))
                    render();
                if (output != null) show(output);
            });
        }, "PersonalAiRequest").start();
    }
}
