package com.yukeshworks.biscuitposter;

import android.content.res.AssetManager;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Rect;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtException;
import ai.onnxruntime.OrtSession;

/**
 * Says what is in a picture, on the phone. The model (TinyCLIP) turns a picture into 512 numbers;
 * words.bin holds the same kind of numbers for each word in words.json, so the closest words win.
 */
final class Eyes {
    private static final int SIZE = 224;
    private static final int DIM = 512;
    private static final float[] MEAN = {0.48145466f, 0.4578275f, 0.40821073f};
    private static final float[] STD = {0.26862954f, 0.26130258f, 0.27577711f};

    private final OrtEnvironment env = OrtEnvironment.getEnvironment();
    private final OrtSession session;
    private final JSONArray things;
    private final JSONArray styles;
    private final JSONArray places;
    private final float[] words;

    Eyes(AssetManager assets) throws Exception {
        env.setTelemetry(false);
        session = env.createSession(read(assets, "vision.onnx"));
        JSONObject names = new JSONObject(new String(read(assets, "words.json"), "UTF-8"));
        things = names.getJSONArray("things");
        styles = names.getJSONArray("styles");
        places = names.getJSONArray("places");
        FloatBuffer b = ByteBuffer.wrap(read(assets, "words.bin")).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer();
        words = new float[b.remaining()];
        b.get(words);
    }

    /** {"things": [[word, score], ... up to 8], "style": "...", "place": "..."} */
    JSONObject look(Bitmap picture) throws Exception {
        int w = picture.getWidth();
        int h = picture.getHeight();
        float[] whole = numbers(picture, new Rect(0, 0, w, h));
        int n = things.length();
        float[] score = new float[n];
        for (int i = 0; i < n; i++) score[i] = dot(whole, 0, i);
        // Four overlapping parts as well, so small things are not missed.
        for (int part = 0; part < 4; part++) {
            int x = (part & 1) * w * 4 / 10;
            int y = (part >> 1) * h * 4 / 10;
            float[] p = numbers(picture, new Rect(x, y, x + Math.max(1, w * 6 / 10), y + Math.max(1, h * 6 / 10)));
            for (int i = 0; i < n; i++) score[i] = Math.max(score[i], dot(p, 0, i) - 0.02f);
        }
        List<Integer> order = new ArrayList<>();
        for (int i = 0; i < n; i++) order.add(i);
        Collections.sort(order, (a, b) -> Float.compare(score[b], score[a]));
        List<Integer> kept = new ArrayList<>();
        JSONArray found = new JSONArray();
        for (int i : order) {
            boolean repeat = false;
            for (int k : kept) repeat |= dot(words, i * DIM, k) > 0.86f; // e.g. "eye" after "eyes"
            if (repeat) continue;
            kept.add(i);
            found.put(new JSONArray().put(things.getString(i)).put(Math.round(score[i] * 1000) / 1000.0));
            if (kept.size() == 8) break;
        }
        return new JSONObject().put("things", found)
                .put("style", styles.getString(best(whole, n, styles.length())))
                .put("place", places.getString(best(whole, n + styles.length(), places.length())));
    }

    private int best(float[] v, int from, int count) {
        int top = 0;
        for (int i = 1; i < count; i++) if (dot(v, 0, from + i) > dot(v, 0, from + top)) top = i;
        return top;
    }

    private float dot(float[] v, int at, int word) {
        float sum = 0;
        for (int i = 0; i < DIM; i++) sum += v[at + i] * words[word * DIM + i];
        return sum;
    }

    private float[] numbers(Bitmap picture, Rect part) throws OrtException {
        Bitmap small = Bitmap.createBitmap(SIZE, SIZE, Bitmap.Config.ARGB_8888);
        new Canvas(small).drawBitmap(picture, part, new Rect(0, 0, SIZE, SIZE), new Paint(Paint.FILTER_BITMAP_FLAG));
        int[] px = new int[SIZE * SIZE];
        small.getPixels(px, 0, SIZE, 0, 0, SIZE, SIZE);
        small.recycle();
        float[] in = new float[3 * px.length];
        for (int i = 0; i < px.length; i++) {
            for (int c = 0; c < 3; c++) {
                in[c * px.length + i] = (((px[i] >> (16 - 8 * c)) & 255) / 255f - MEAN[c]) / STD[c];
            }
        }
        try (OnnxTensor t = OnnxTensor.createTensor(env, FloatBuffer.wrap(in), new long[]{1, 3, SIZE, SIZE});
             OrtSession.Result r = session.run(Collections.singletonMap("image", t))) {
            return ((float[][]) r.get(0).getValue())[0];
        }
    }

    private static byte[] read(AssetManager assets, String name) throws IOException {
        try (InputStream in = assets.open(name)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream(Math.max(in.available(), 1024));
            byte[] buf = new byte[65536];
            for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
            return out.toByteArray();
        }
    }
}
