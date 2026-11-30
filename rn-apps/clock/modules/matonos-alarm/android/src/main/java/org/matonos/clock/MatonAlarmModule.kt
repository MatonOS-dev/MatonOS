package org.matonos.clock

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.util.Log
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar

class MatonAlarmModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("MatonAlarm")
    AsyncFunction("saveAlarms") { alarms: List<Map<String, Any>> -> save(requireNotNull(appContext.reactContext), alarms) }
    AsyncFunction("getAlarms") {
      val c = requireNotNull(appContext.reactContext)
      val stored = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("alarms", "[]") ?: "[]"
      val json = JSONArray(stored)
      (0 until json.length()).map { i ->
        val item = json.getJSONObject(i)
        val days = item.optJSONArray("days") ?: JSONArray()
        mapOf("id" to item.getString("id"), "hour" to item.getInt("hour"), "minute" to item.getInt("minute"), "days" to (0 until days.length()).map(days::getInt), "label" to item.optString("label", "Alarm"), "enabled" to item.optBoolean("enabled"))
      }
    }
    AsyncFunction("scheduleTimer") { id: String, durationMs: Long, label: String ->
      val context = requireNotNull(appContext.reactContext)
      val intent = Intent(context, AlarmReceiver::class.java).putExtra("id", "timer:$id").putExtra("label", label)
      val pi = PendingIntent.getBroadcast(context, "timer:$id".hashCode(), intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
      manager(context).setAlarmClock(AlarmManager.AlarmClockInfo(System.currentTimeMillis() + durationMs, pi), pi)
    }
    AsyncFunction("cancelTimer") { id: String ->
      val context = requireNotNull(appContext.reactContext)
      val pi = PendingIntent.getBroadcast(context, "timer:$id".hashCode(), Intent(context, AlarmReceiver::class.java), PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE)
      if (pi != null) manager(context).cancel(pi)
    }
  }

  companion object {
    private const val PREFS = "matonos_clock"
    fun manager(c: Context) = c.getSystemService(AlarmManager::class.java)
    fun save(c: Context, alarms: List<Map<String, Any>>) {
      val array = JSONArray()
      alarms.forEach { a -> array.put(JSONObject(a)) }
      c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("alarms", array.toString()).apply()
      schedule(c)
    }
    fun schedule(c: Context) {
      try {
        val prefs = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val alarms = JSONArray(prefs.getString("alarms", "[]") ?: "[]")
        val am = manager(c)
        val ids = mutableSetOf<Int>()
        for (i in 0 until alarms.length()) {
          val a = alarms.getJSONObject(i)
          if (!a.optBoolean("enabled")) continue
          val id = a.getString("id"); val request = id.hashCode(); ids.add(request)
          val cal = Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, a.getInt("hour")); set(Calendar.MINUTE, a.getInt("minute")); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
            val days = a.optJSONArray("days") ?: JSONArray()
            val today = get(Calendar.DAY_OF_WEEK) - Calendar.SUNDAY
            if (days.length() == 0) { if (timeInMillis <= System.currentTimeMillis()) add(Calendar.DAY_OF_YEAR, 1) }
            else {
              var delta = 8
              for (d in 0 until days.length()) { val n = (days.getInt(d) - today + 7) % 7; val candidate = if (n == 0 && timeInMillis <= System.currentTimeMillis()) 7 else n; if (candidate < delta) delta = candidate }
              add(Calendar.DAY_OF_YEAR, delta)
            }
          }
          val intent = Intent(c, AlarmReceiver::class.java).putExtra("id", id).putExtra("label", a.optString("label", "Alarm"))
          val pi = PendingIntent.getBroadcast(c, request, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
          am.setAlarmClock(AlarmManager.AlarmClockInfo(cal.timeInMillis, pi), pi)
        }
        Log.i("MatonAlarm", "scheduled enabled alarms=${ids.size}")
      } catch (e: Exception) { Log.e("MatonAlarm", "failed scheduling alarms", e); throw e }
    }
  }
}
