# The client core's engine (packages/core/native/engine.cpp, shared with the iOS app) and its JNI (jni.cpp): Hermes
# (com.facebook.react:hermes-android) and the JSI it is built against (com.facebook.react:react-android of the same
# release), both through prefab.
cmake_minimum_required(VERSION 3.22.1)
project(tilde_core CXX)
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

find_package(hermes-engine REQUIRED CONFIG)
find_package(ReactAndroid REQUIRED CONFIG)

set(CORE_NATIVE ${CMAKE_CURRENT_SOURCE_DIR}/../../../../../../packages/core/native)
add_library(tilde_core SHARED jni.cpp ${CORE_NATIVE}/engine.cpp)
target_include_directories(tilde_core PRIVATE ${CORE_NATIVE})
target_compile_options(tilde_core PRIVATE -fexceptions -frtti -O2 -Wall)
target_link_libraries(tilde_core hermes-engine::libhermes ReactAndroid::jsi log)
target_link_options(tilde_core PRIVATE -Wl,-z,max-page-size=16384)

# The phones' iroh (clients/packages/mesh/native), where Gradle got it (core/build.gradle.kts `meshNative`): the
# engine answers the core's `mesh.*` operations with it. Without it the app reaches no station. Its `state` says
# whether there is one; a change to it configures this again.
if(TILDE_MESH_DIR AND EXISTS ${TILDE_MESH_DIR}/state)
  set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS ${TILDE_MESH_DIR}/state)
  file(READ ${TILDE_MESH_DIR}/state mesh_state)
  if(mesh_state STREQUAL "linked")
    add_library(tilde_mesh STATIC IMPORTED)
    set_target_properties(tilde_mesh PROPERTIES IMPORTED_LOCATION ${TILDE_MESH_DIR}/libtilde_mesh.a)
    target_compile_definitions(tilde_core PRIVATE TILDE_MESH=1)
    target_link_libraries(tilde_core tilde_mesh)
  endif()
endif()
