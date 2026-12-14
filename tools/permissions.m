#import <CoreBluetooth/CoreBluetooth.h>
#import <CoreGraphics/CoreGraphics.h>
#import <IOBluetooth/IOBluetooth.h>
#include <node_api.h>
#include <stdlib.h>

napi_value SetReloadButton(napi_env env, napi_callback_info info);

typedef struct {
    napi_async_work work;
    napi_deferred completion;
} BluetoothRequest;

static napi_value BluetoothStatus(napi_env env, napi_callback_info info) {
    const char *status = "unknown";
    switch (CBCentralManager.authorization) {
        case CBManagerAuthorizationNotDetermined: status = "not-determined"; break;
        case CBManagerAuthorizationRestricted: status = "restricted"; break;
        case CBManagerAuthorizationDenied: status = "denied"; break;
        case CBManagerAuthorizationAllowedAlways: status = "granted"; break;
    }
    napi_value value;
    napi_create_string_utf8(env, status, NAPI_AUTO_LENGTH, &value);
    return value;
}

static void TriggerBluetoothConsent(napi_env env, void *context) {
    // macOS may wait for a response. Discard the result and keep the window responsive.
    @autoreleasepool { (void)[IOBluetoothDevice pairedDevices]; }
}

static void FinishBluetoothConsent(napi_env env, napi_status status, void *context) {
    BluetoothRequest *request = context;
    napi_value value;
    napi_get_undefined(env, &value);
    napi_resolve_deferred(env, request->completion, value);
    if (request->work) napi_delete_async_work(env, request->work);
    free(request);
}

static napi_value RequestBluetooth(napi_env env, napi_callback_info info) {
    BluetoothRequest *request = calloc(1, sizeof(*request));
    if (!request) {
        napi_throw_error(env, NULL, "Impossible de préparer la demande Bluetooth.");
        return NULL;
    }
    napi_value promise, name;
    napi_create_promise(env, &request->completion, &promise);
    napi_create_string_utf8(env, "Bluetooth permission", NAPI_AUTO_LENGTH, &name);
    napi_status created = napi_create_async_work(env, NULL, name, TriggerBluetoothConsent,
        FinishBluetoothConsent, request, &request->work);
    if (created != napi_ok || napi_queue_async_work(env, request->work) != napi_ok) {
        FinishBluetoothConsent(env, created, request);
    }
    return promise;
}

static napi_value ScreenAccess(napi_env env, napi_callback_info info) {
    napi_value value;
    napi_get_boolean(env, CGPreflightScreenCaptureAccess(), &value);
    return value;
}

static napi_value RequestScreen(napi_env env, napi_callback_info info) {
    napi_value value;
    napi_get_boolean(env, CGRequestScreenCaptureAccess(), &value);
    return value;
}

NAPI_MODULE_INIT() {
    napi_property_descriptor methods[] = {
        { .utf8name = "bluetoothStatus", .method = BluetoothStatus },
        { .utf8name = "requestBluetooth", .method = RequestBluetooth },
        { .utf8name = "screenAccess", .method = ScreenAccess },
        { .utf8name = "requestScreen", .method = RequestScreen },
        { .utf8name = "setReloadButton", .method = SetReloadButton },
    };
    napi_define_properties(env, exports, sizeof(methods) / sizeof(methods[0]), methods);
    return exports;
}
