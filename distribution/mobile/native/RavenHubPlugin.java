package app.ravenos.home;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.Proxy;
import java.net.UnknownHostException;
import java.util.Collections;
import java.util.Locale;
import java.util.concurrent.TimeUnit;
import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;
import org.json.JSONArray;
import org.json.JSONObject;

/** The WebView cannot choose the method, URL, proxy, headers or trust roots. */
@CapacitorPlugin(name = "RavenHub")
public final class RavenHubPlugin extends Plugin {
    private static final int LIMIT = 16 * 1024 * 1024;
    private static final String UNREACHABLE = "Check your hub address, local network access and trusted TLS certificate.";

    @PluginMethod
    public void read(PluginCall call) {
        try {
            String provider = call.getString("provider", "");
            boolean homey = provider.equals("homey");
            if (!homey && !provider.equals("assistant")) throw new IllegalArgumentException();
            String address = call.getString("address", "");
            InetAddress destination = privateAddress(address);
            String key = call.getString("key", "");
            if (!key.matches("[!-~]{1,4096}")) throw new IllegalArgumentException();
            Object suppliedPort = call.getData().opt("port");
            int port = homey ? 443 : 8123;
            if (suppliedPort != null) {
                if (!(suppliedPort instanceof Number)) throw new IllegalArgumentException();
                double numeric = ((Number) suppliedPort).doubleValue();
                if (numeric != 443 && (homey || numeric != 8123)) throw new IllegalArgumentException();
                port = (int) numeric;
            }
            String name = homey ? address.replace('.', '-') + ".homey.homeylocal.com"
                                : call.getString("hostname", "");
            if (!name.isEmpty() && !validHostname(name)) throw new IllegalArgumentException();
            String host = name.isEmpty() ? address : name.toLowerCase(Locale.ROOT);
            String path = homey ? "/api/manager/devices/device/" : "/api/states";
            Request request = new Request.Builder()
                .url("https://" + host + ":" + port + path)
                .header("Accept", "application/json")
                .header("Authorization", "Bearer " + key)
                .get().build();

            // A new pool prevents connection sharing across different hubs
            // using the same TLS hostname. OkHttp verifies the URL host.
            OkHttpClient client = new OkHttpClient.Builder()
                .dns(query -> {
                    if (!host.equals(query)) throw new UnknownHostException();
                    return Collections.singletonList(destination);
                })
                .proxy(Proxy.NO_PROXY)
                .followRedirects(false).followSslRedirects(false)
                .retryOnConnectionFailure(false)
                .callTimeout(12, TimeUnit.SECONDS)
                .build();
            client.newCall(request).enqueue(new Callback() {
                @Override public void onFailure(Call ignored, IOException cause) {
                    call.reject(UNREACHABLE, "502");
                }

                @Override public void onResponse(Call ignored, Response response) {
                    try (Response r = response) {
                        if (r.code() == 401 || r.code() == 403) {
                            call.reject("Hub denied access. Check the credential and read permissions.", "403");
                            return;
                        }
                        if (r.code() != 200) throw new IOException();
                        String json = boundedBody(r.body());
                        JSObject result = new JSObject();
                        result.put("devices", homey ? new JSONObject(json) : new JSONArray(json));
                        String id = r.header("x-homey-id");
                        if (homey && id != null && id.length() <= 256) result.put("identity", id);
                        call.resolve(result);
                    } catch (Exception ignoredError) {
                        call.reject("The hub returned an invalid or oversized device list.", "502");
                    }
                }
            });
        } catch (Exception ignored) {
            call.reject("Check the provider, private IPv4 address, HTTPS port, hostname and credential.", "400");
        }
    }

    private static InetAddress privateAddress(String text) throws UnknownHostException {
        String[] parts = text.split("\\.", -1);
        if (parts.length != 4) throw new IllegalArgumentException();
        byte[] bytes = new byte[4];
        for (int i = 0; i < 4; i++) {
            if (!parts[i].matches("0|[1-9][0-9]{0,2}")) throw new IllegalArgumentException();
            int value = Integer.parseInt(parts[i]);
            if (value > 255) throw new IllegalArgumentException();
            bytes[i] = (byte) value;
        }
        int a = bytes[0] & 255, b = bytes[1] & 255;
        if (!(a == 10 || (a == 172 && b >= 16 && b <= 31) || (a == 192 && b == 168)))
            throw new IllegalArgumentException();
        return InetAddress.getByAddress(bytes);
    }

    private static boolean validHostname(String name) {
        if (name.length() > 253) return false;
        String[] parts = name.split("\\.", -1);
        if (parts.length < 2 || !parts[parts.length-1].matches("[a-zA-Z].*")) return false;
        for (String part : parts)
            if (!part.matches("[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?")) return false;
        return true;
    }

    private static String boundedBody(ResponseBody body) throws IOException {
        if (body == null || body.contentLength() > LIMIT) throw new IOException();
        try (InputStream stream = body.byteStream()) {
            ByteArrayOutputStream data = new ByteArrayOutputStream();
            byte[] chunk = new byte[16384];
            for (int n; (n = stream.read(chunk)) != -1; ) {
                if (data.size() + n > LIMIT) throw new IOException();
                data.write(chunk, 0, n);
            }
            return data.toString("UTF-8");
        }
    }
}
